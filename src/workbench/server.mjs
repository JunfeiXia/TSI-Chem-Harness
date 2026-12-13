// SPDX-License-Identifier: Apache-2.0
import childProcess from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { buildPage, demoDesk } from './page.mjs'
import { challengeIds } from '../batch.mjs'
import { trialIds } from '../trial.mjs'
import { assistedRanking } from '../core/assisted-ranking.mjs'
import { loadPrecedents } from '../core/precedents.mjs'

const engine = fileURLToPath(new URL('../../tools/chem/engine.py', import.meta.url))
const maxRequest = 2048
// Two 4 MiB files, base64-encoded, plus a small JSON tuple envelope.
const maxPreview = 2 * 4 * Math.ceil((4 * 1024 * 1024) / 3) + 128
const maxResponse = 1024 * 1024
const maxConcurrent = 2
const unavailable = [503, { error: 'engine_unavailable' }]

function decodeResult(code, bytes) {
  try {
    const result = JSON.parse(bytes.toString('utf8'))
    if (typeof result?.error === 'string' && /^[a-z_]{1,64}$/.test(result.error)) {
      const missing = /_(unavailable|unverified)$/.test(result.error)
      return [missing ? 503 : 400, { error: result.error }]
    }
    if (code === 0 && result?.query && result.similarities) return [200, result]
  } catch {
    // Do not expose local paths or diagnostics from a broken Python environment.
  }
  return unavailable
}

function match(python, body, response) {
  return new Promise(resolve => {
    const child = childProcess.spawn(python, ['-B', engine, 'match'], {
      shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    })
    const chunks = []
    let error, size = 0
    const stop = () => child.kill('SIGKILL')
    const timer = setTimeout(() => {
      error = [504, { error: 'engine_timeout' }]
      stop()
    }, 20_000)
    response.once('close', stop)
    child.once('error', () => { error ??= unavailable })
    child.stdin.on('error', () => { error ??= unavailable })
    child.stdout.on('error', () => { error ??= unavailable })
    child.stdout.on('data', chunk => {
      size += chunk.length
      if (size > maxResponse) {
        error = unavailable
        stop()
      } else chunks.push(chunk)
    })
    child.once('close', code => {
      clearTimeout(timer)
      response.off('close', stop)
      resolve(error ?? decodeResult(code, Buffer.concat(chunks)))
    })
    child.stdin.end(body)
  })
}

// Parsing two workbooks can block on local Python processes. Keep the event
// loop responsive and hold the concurrency slot until the worker has exited.
function preview(body, response) {
  return new Promise(resolve => {
    const bytes = Uint8Array.from(body)
    const worker = new Worker(new URL('./preview.mjs', import.meta.url), {
      workerData: bytes, transferList: [bytes.buffer], execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 128 },
      env: Object.fromEntries(Object.entries(process.env).filter(([name]) =>
        /^(TSI_INTAKE_PYTHON|PATH|PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|LANG|LC_ALL)$/i.test(name)))
    })
    let result = unavailable
    const stop = () => { void worker.terminate() }
    const timeout = setTimeout(() => {
      result = [504, { error: 'engine_timeout' }]
      stop()
    }, 35_000)
    response.once('close', stop)
    worker.once('message', value => { result = value })
    worker.once('error', () => { result = unavailable })
    worker.once('exit', () => {
      clearTimeout(timeout)
      response.off('close', stop)
      resolve(result)
    })
  })
}

async function handleQuery(req, res, python, index, ask) {
  const isPreview = req.url === '/api/dossier'
  const limit = isPreview ? maxPreview : maxRequest
  const tooLarge = [413, { error: 'request_too_large' }]
  if (Number(req.headers['content-length']) > limit) return tooLarge
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) return tooLarge
    chunks.push(chunk)
  }
  if (isPreview) return res.destroyed ? unavailable : preview(Buffer.concat(chunks), res)
  let data
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
    if (req.url === '/api/assist' || req.url === '/api/rank') {
      const match = /^"([KT][0-9]{3})"$/.exec(text)
      if (!match || res.destroyed) return [400, { error: 'invalid_request' }]
      return ask(match[1], req.url === '/api/rank')
    }
    if (req.url === '/api/precedents') {
      // A fixed tuple admits no path, source selector or duplicate keys.
      const args = JSON.parse(text)
      if (!Array.isArray(args) || args.length !== 2 || typeof args[0] !== 'string' ||
          args[0].length > 512 || !Number.isInteger(args[1]) || args[1] < 0 || args[1] > 750) {
        return [400, { error: 'invalid_request' }]
      }
      if (!index.summary.loaded) return [503, { error: 'ord_unavailable' }]
      const { total, rows } = index.browse(args[0], 6, args[1])
      const records = rows.map(row => {
        const { exact, productOnly } = index.match(row.product, row.reactants)
        return { ...row, exact, productOnly }
      })
      return [200, { total, rows: records, source: index.summary.source, authorized: false }]
    }
    // Reject duplicate keys as well as extra fields. JSON.parse alone keeps the last duplicate.
    if (!/^\s*\{\s*"(?:smiles|name)"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}\s*$/.test(text)) {
      return [400, { error: 'invalid_request' }]
    }
    data = JSON.parse(text)
    if (!(data.smiles ?? data.name).trim()) return [400, { error: 'invalid_request' }]
  } catch {
    return [400, { error: 'invalid_request' }]
  }
  if (res.destroyed) return unavailable
  return match(python, JSON.stringify(data), res)
}

export function createWorkbenchServer(indexPath = process.env.TSI_ORD_INDEX, assist) {
  const token = randomBytes(32).toString('hex')
  const index = loadPrecedents(indexPath)
  const html = buildPage(token, index, Boolean(assist))
  let remaining = 4
  async function ask(id, rank) {
    if (!challengeIds().includes(id) && !(rank && trialIds().includes(id))) return [400, { error: 'invalid_request' }]
    if (!remaining) return [429, { error: 'limit' }]
    remaining--
    const result = await assist(id)
    return [200, rank ? assistedRanking(id, result) : result]
  }
  const python = process.env.TSI_CHEM_PYTHON || 'python'
  let running = 0
  const server = createServer({ headersTimeout: 5_000, requestTimeout: 10_000 }, async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', Connection: 'close' })
      res.end(JSON.stringify(body))
    }
    const host = '127.0.0.1:' + req.socket.localPort
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    if (req.headers.host !== host) return send(403, { error: 'forbidden' })
    if (req.method === 'GET' && (req.url === '/' || req.url === '/desk')) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(req.url === '/' ? html : demoDesk())
    }
    if (req.method !== 'POST' || (!['/api/match', '/api/precedents', '/api/dossier'].includes(req.url) &&
        !(assist && ['/api/assist', '/api/rank'].includes(req.url)))) {
      return send(404, { error: 'not_found' })
    }
    if (req.headers.origin !== 'http://' + host || req.headers['x-tsi-token'] !== token) {
      return send(403, { error: 'forbidden' })
    }
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) {
      return send(415, { error: 'unsupported_media_type' })
    }
    if (running >= maxConcurrent) return send(429, { error: 'busy' })
    running++
    try {
      const result = await handleQuery(req, res, python, index, ask)
      if (!res.destroyed) send(...result)
    } catch {
      if (!res.destroyed && !res.headersSent) send(...unavailable)
    } finally {
      running--
    }
  })
  return server
}
