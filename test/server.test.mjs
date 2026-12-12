// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { request } from 'node:http'
import { isAbsolute } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { createWorkbenchServer } from '../src/workbench/server.mjs'

async function open(t, indexPath = '') {
  const server = createWorkbenchServer(indexPath)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const { port } = server.address()
  function call(method, path, headers = {}, body = '') {
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, method, path, headers, agent: false }, res => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { text += chunk })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
        res.on('error', reject)
      })
      req.on('error', reject)
      req.end(body)
    })
  }
  const page = await call('GET', '/')
  assert.equal(page.status, 200)
  assert.equal(page.headers['cache-control'], 'no-store')
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/)
  const token = page.text.match(/<meta name="tsi-token" content="([a-f0-9]{64})">/)?.[1]
  assert.ok(token)
  const headers = { 'content-type': 'application/json', origin: 'http://127.0.0.1:' + port, 'x-tsi-token': token }
  const post = (body, overrides) => call('POST', '/api/match', { ...headers, ...overrides }, body)
  const browse = (args, overrides) => call('POST', '/api/precedents', { ...headers, ...overrides }, JSON.stringify(args))
  return { call, post, token, browse }
}

test('public record queries cannot select files, run Python, or bypass request checks', async t => {
  const spawn = t.mock.method(childProcess, 'spawn', () => { throw new Error('unexpected launch') })
  const { browse } = await open(t)
  assert.equal((await browse(['', 0])).status, 503)
  assert.equal((await browse(['', 0], { origin: 'null' })).status, 403)
  assert.equal((await browse(['', 0], { 'x-tsi-token': 'other' })).status, 403)
  for (const args of [['', -1], ['x'.repeat(513), 0], ['1', 751], ['1', 1.5],
    {}, null, [null, 0], [{ path: 'source' }, 0], ['', 0, 1]]) {
    assert.equal((await browse(args)).status, 400)
  }
  assert.equal(spawn.mock.callCount(), 0)
  assert.throws(() => createWorkbenchServer('private/path'), /verified local ORD index/)
})

test('verified record search preserves an actual zero and an outlier, with bounded pages', {
  skip: !process.env.TSI_ORD_INDEX && 'Set TSI_ORD_INDEX to enable local ORD integration',
}, async t => {
  const { browse } = await open(t, process.env.TSI_ORD_INDEX)
  const read = async (q, n = 0) => JSON.parse((await browse([q, n])).text)
  const page = await read('', 6)
  assert.equal(page.total, 750)
  assert.equal(page.rows.length, 6)
  assert.equal(page.rows[0].row, 7)
  assert.equal(page.authorized, false)
  assert.equal((await read('45')).rows[0].measurements[0].value, 0)
  assert.ok((await read('136')).rows[0].measurements[0].value > 100)
  assert.equal((await read('percentage_out_of_range')).total, 6)
  assert.equal((await read('yield_zero')).total, 134)
  assert.equal((await read('aaa-no-record')).total, 0)
})

test('workbench restricts the host, origin, token, endpoint and request shape before spawning', async t => {
  const spawn = t.mock.method(childProcess, 'spawn', () => { throw new Error('unexpected launch') })
  const { call, post, token } = await open(t)
  const other = await open(t)
  assert.notEqual(token, other.token)
  assert.equal((await call('GET', '/', { host: 'localhost' })).status, 403)
  assert.equal((await call('GET', '/?input=private')).status, 404)
  assert.equal((await call('GET', '/api/match')).status, 404)
  assert.equal((await call('POST', '/api/match')).status, 403)
  const body = '{"smiles":"CCO"}'
  for (const headers of [{ host: '127.0.0.1:1' }, { origin: 'null' }, { origin: 'http://elsewhere' },
    { 'x-tsi-token': '' }, { 'x-tsi-token': other.token }]) {
    assert.equal((await post(body, headers)).status, 403)
  }
  assert.equal((await post(body, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await post('x'.repeat(2049))).status, 413)
  for (const invalid of ['[]', 'null', '{', '{}', '{"name":"x","smiles":"x"}',
    '{"name":42}', '{"smiles":["O"]}', '{"name":"x","name":"y"}', '{"name":"x","path":"secret"}',
    Buffer.from([0xff, 0xfe])]) {
    const result = await post(invalid)
    assert.equal(result.status, 400)
    assert.deepEqual(JSON.parse(result.text), { error: 'invalid_request' })
  }
  assert.equal(spawn.mock.callCount(), 0)
})

function mockEngine(t, receive) {
  return t.mock.method(childProcess, 'spawn', (binary, args, config) => {
    const child = new EventEmitter()
    child.stdin = new PassThrough()
    child.stdout = new PassThrough()
    const finish = (value, code = 0) => {
      child.stdout.end(JSON.stringify(value))
      child.emit('close', code)
    }
    child.kill = () => finish(null, 1)
    child.stdin.on('data', data => receive(JSON.parse(data), finish))
    return child
  })
}

test('input travels only through stdin and only fixed error codes reach the browser', async t => {
  const { post } = await open(t)
  const fake = { query: { formula: 'sample' }, similarities: {} }
  const spawn = mockEngine(t, (input, finish) => {
    if (input.name) finish({ error: 'opsin_unavailable', detail: 'private' }, 2)
    else if (input.smiles === 'bad') finish({ error: 'invalid_smiles' }, 2)
    else finish(fake)
  })
  const result = await post('{"smiles":"private"}', { 'content-type': 'application/json; charset=utf-8' })
  assert.equal(result.status, 200)
  assert.deepEqual(JSON.parse(result.text), fake)
  const [binary, args, config] = spawn.mock.calls[0].arguments
  assert.equal(binary, process.env.TSI_CHEM_PYTHON || 'python')
  assert.equal(args.length, 3)
  assert.equal(args[0], '-B')
  assert.ok(isAbsolute(args[1]) && args[1].endsWith('engine.py'))
  assert.equal(args[2], 'match')
  assert.equal(config.shell, false)
  assert.equal(config.windowsHide, true)
  assert.equal(config.stdio[2], 'ignore')
  const unavailable = await post('{"name":"test"}')
  assert.equal(unavailable.status, 503)
  assert.deepEqual(JSON.parse(unavailable.text), { error: 'opsin_unavailable' })
  const invalid = await post('{"smiles":"bad"}')
  assert.equal(invalid.status, 400)
  assert.deepEqual(JSON.parse(invalid.text), { error: 'invalid_smiles' })
})

test('concurrent matches are bounded and a released slot can be reused', async t => {
  const { post } = await open(t)
  const pending = []
  const ready = Promise.withResolvers()
  mockEngine(t, (input, finish) => {
    pending.push(finish)
    if (pending.length === 2) ready.resolve()
    if (pending.length > 2) finish({ query: {}, similarities: {} })
  })
  const body = '{"smiles":"O"}'
  const first = post(body)
  const second = post(body)
  await ready.promise
  const extra = await post(body)
  for (const finish of pending.slice(0, 2)) finish({ query: {}, similarities: {} })
  assert.equal(extra.status, 429)
  assert.deepEqual((await Promise.all([first, second])).map(r => r.status), [200, 200])
  assert.equal((await post(body)).status, 200)
})

test('an unavailable Python executable returns a generic error without leaking its path', async t => {
  const saved = process.env.TSI_CHEM_PYTHON
  process.env.TSI_CHEM_PYTHON = 'tsi-nonexistent-interpreter/secret'
  try {
    const { post } = await open(t)
    const { status, text } = await post('{"smiles":"O"}')
    assert.equal(status, 503)
    assert.deepEqual(JSON.parse(text), { error: 'engine_unavailable' })
  } finally {
    if (saved === undefined) delete process.env.TSI_CHEM_PYTHON
    else process.env.TSI_CHEM_PYTHON = saved
  }
})
