// SPDX-License-Identifier: Apache-2.0
import childProcess from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { buildPage } from './page.mjs'

const engine = fileURLToPath(new URL('../../tools/chem/engine.py', import.meta.url))
const maxRequest = 2048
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

async function handleMatch(req, res, python) {
  const tooLarge = [413, { error: 'request_too_large' }]
  if (Number(req.headers['content-length']) > maxRequest) return tooLarge
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxRequest) return tooLarge
    chunks.push(chunk)
  }
  let data
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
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

export function createWorkbenchServer() {
  const token = randomBytes(32).toString('hex')
  const html = buildPage(token)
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
    if (req.method === 'GET' && req.url === '/') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(html)
    }
    if (req.method !== 'POST' || req.url !== '/api/match') return send(404, { error: 'not_found' })
    if (req.headers.origin !== 'http://' + host || req.headers['x-tsi-token'] !== token) {
      return send(403, { error: 'forbidden' })
    }
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) {
      return send(415, { error: 'unsupported_media_type' })
    }
    if (running >= maxConcurrent) return send(429, { error: 'busy' })
    running++
    try {
      send(...await handleMatch(req, res, python))
    } catch {
      if (!res.destroyed && !res.headersSent) send(...unavailable)
    } finally {
      running--
    }
  })
  return server
}
