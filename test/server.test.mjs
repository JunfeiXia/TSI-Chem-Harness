// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { request } from 'node:http'
import { isAbsolute } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { assistChange, runHostedAssist } from '../src/core/assistant.mjs'
import { knowledgeCatalog } from '../src/core/knowledge.mjs'
import { rankEvidence } from '../src/core/ranking.mjs'
import { demoDesk } from '../src/workbench/page.mjs'
import { createWorkbenchServer } from '../src/workbench/server.mjs'

async function open(t, indexPath = '', adapter) {
  const server = createWorkbenchServer(indexPath, adapter)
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
  const assist = (body, overrides) => call('POST', '/api/assist', { ...headers, ...overrides }, body)
  const rank = (body, overrides) => call('POST', '/api/rank', { ...headers, ...overrides }, body)
  return { call, post, token, browse, assist, rank, liveAssist: page.text.includes('"liveAssist":true') }
}

test('online assistance is disabled by default and the isolated desk has no token or online actions', async t => {
  const { call, token, assist, rank, liveAssist } = await open(t)
  assert.equal(liveAssist, false)
  const disabled = await assist('"K001"')
  assert.equal(disabled.status, 404)
  assert.deepEqual(JSON.parse(disabled.text), { error: 'not_found' })
  const disabledRank = await rank('"T001"')
  assert.equal(disabledRank.status, 404)
  assert.deepEqual(JSON.parse(disabledRank.text), { error: 'not_found' })
  const desk = await call('GET', '/desk')
  assert.equal(desk.status, 200)
  assert.equal(desk.text, demoDesk())
  assert.match(desk.headers['content-type'], /^text\/html/)
  assert.equal(desk.headers['cache-control'], 'no-store')
  assert.match(desk.headers['content-security-policy'], /frame-ancestors 'none'/)
  assert.match(desk.text, /connect-src 'none'/)
  assert.doesNotMatch(desk.text, /tsi-token|\/api\/(assist|rank)/)
  assert.ok(!desk.text.includes(token))
  assert.equal((await call('GET', '/desk', { host: 'example.invalid' })).status, 403)
  assert.equal((await call('GET', '/desk?path=private')).status, 404)
  assert.equal((await call('POST', '/desk')).status, 404)
})

test('explicit assistance accepts only same-origin authenticated catalogue IDs and reserves four attempts', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected network') })
  const adapter = t.mock.fn(async id => assistChange(id))
  const { call, assist, liveAssist } = await open(t, '', adapter)
  assert.equal(liveAssist, true)
  assert.equal((await call('GET', '/desk')).text, demoDesk())
  assert.equal((await call('GET', '/api/assist')).status, 404)
  assert.equal((await call('POST', '/api/assist')).status, 403)
  for (const headers of [{ origin: 'null' }, { origin: 'http://127.0.0.1:1' }, { host: 'example.invalid' },
    { 'x-tsi-token': '' }, { 'x-tsi-token': '0'.repeat(64) }]) {
    assert.equal((await assist('"K001"', headers)).status, 403)
  }
  assert.equal((await assist('"K001"', { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await assist('x'.repeat(2049))).status, 413)
  for (const body of ['K001', '"K000"', '"K073"', '"k001"', '"K0001"', '["K001"]', 'null',
    '{"caseId":"K001"}', '{"path":"private"}', '"K001" "K002"', '"../secret"', Buffer.from([0xff])]) {
    const invalid = await assist(body)
    assert.equal(invalid.status, 400)
    assert.deepEqual(JSON.parse(invalid.text), { error: 'invalid_request' })
  }
  assert.equal(adapter.mock.callCount(), 0)
  const ids = ['K001', 'K019', 'K038', 'K072']
  for (const id of ids) {
    const result = await assist(JSON.stringify(id))
    assert.equal(result.status, 200)
    assert.deepEqual(JSON.parse(result.text), assistChange(id))
    assert.equal(result.headers['cache-control'], 'no-store')
  }
  await call('GET', '/')
  const denied = await assist('"K055"')
  assert.equal(denied.status, 429)
  assert.deepEqual(JSON.parse(denied.text), { error: 'limit' })
  assert.deepEqual(adapter.mock.calls.map(c => c.arguments), ids.map(id => [id]))
  assert.equal(network.mock.callCount(), 0)
})

test('concurrent assist calls hold slots, failures count against quota and never reveal diagnostics', async t => {
  const ready = Promise.withResolvers()
  const release = Promise.withResolvers()
  let calls = 0
  const { assist } = await open(t, '', async id => {
    if (++calls === 2) ready.resolve()
    if (calls <= 2) await release.promise
    if (id === 'K002') throw new Error('private provider diagnostic')
    return assistChange(id)
  })
  const pending = [assist('"K001"'), assist('"K002"')]
  await ready.promise
  const busy = await assist('"K003"').finally(() => release.resolve())
  const [ok, failed] = await Promise.all(pending)
  assert.equal(busy.status, 429)
  assert.deepEqual(JSON.parse(busy.text), { error: 'busy' })
  assert.equal(ok.status, 200)
  assert.equal(failed.status, 503)
  assert.deepEqual(JSON.parse(failed.text), { error: 'engine_unavailable' })
  assert.equal((await assist('"K003"')).status, 200)
  assert.equal((await assist('"K004"')).status, 200)
  assert.equal((await assist('"K005"')).status, 429)
  assert.equal(calls, 4)
})

test('opt-in ranking authenticates requests and shares four model attempts with assistance', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network'))
  const hosted = await runHostedAssist('T054', async ([system]) => ({
    role: 'assistant', content: system.content.split('\n').at(-1)
  }))
  assert.equal(hosted.source, 'model')
  const adapter = t.mock.fn(async id => id === hosted.caseId ? hosted : assistChange(id))
  const { call, rank, assist, liveAssist } = await open(t, '', adapter)
  assert.equal(liveAssist, true)
  assert.equal((await call('GET', '/api/rank')).status, 404)
  assert.equal((await call('POST', '/api/rank?caseId=T001')).status, 404)
  assert.equal((await call('POST', '/api/rank')).status, 403)
  for (const headers of [{ origin: 'null' }, { origin: 'http://127.0.0.1:1' }, { host: 'example.invalid' },
    { 'x-tsi-token': '' }, { 'x-tsi-token': '0'.repeat(64) }]) {
    assert.equal((await rank('"T001"', headers)).status, 403)
  }
  assert.equal((await rank('"T001"', { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await rank('x'.repeat(2049))).status, 413)
  assert.equal((await assist('"T001"')).status, 400)
  for (const body of ['T001', '"T000"', '"T055"', '"K073"', '"t001"', '"../secret"', '["K001"]',
    '{"caseId":"T001"}', '{"caseId":"K001","tables":{}}', '{"path":"secret"}', '{"prompt":"secret"}',
    '"K001" "T001"', Buffer.from([0xff])]) {
    const invalid = await rank(body)
    assert.equal(invalid.status, 400)
    assert.deepEqual(JSON.parse(invalid.text), { error: 'invalid_request' })
  }
  assert.equal(adapter.mock.callCount(), 0)
  const { digest } = knowledgeCatalog()
  for (const id of ['T001', 'K072', 'T054']) {
    const response = await rank(JSON.stringify(id))
    assert.equal(response.status, 200)
    assert.equal(response.headers['cache-control'], 'no-store')
    const result = JSON.parse(response.text)
    const brief = id === hosted.caseId ? hosted : assistChange(id)
    assert.deepEqual(result, rankEvidence(id, brief))
    assert.equal(result.assistDigest, brief.digest)
    assert.equal(result.source, brief.source)
    assert.equal(result.knowledgeDigest, digest)
    assert.equal(result.authorized, false)
    assert.doesNotMatch(response.text, /"tables"|"reviewer"|"expected"|"prompt"|"opinion"/)
  }
  assert.equal((await assist('"K001"')).status, 200)
  await call('GET', '/')
  for (const denied of [await rank('"K002"'), await assist('"K002"')]) {
    assert.equal(denied.status, 429)
    assert.deepEqual(JSON.parse(denied.text), { error: 'limit' })
  }
  assert.deepEqual(adapter.mock.calls.map(c => c.arguments), [['T001'], ['K072'], ['T054'], ['K001']])
  assert.equal(network.mock.callCount(), 0)
})

test('ranking shares active slots, counts rejected adapter replies and preserves a verified fallback', async t => {
  const ready = Promise.withResolvers()
  const release = Promise.withResolvers()
  const fallback = await runHostedAssist('T004', async () => { throw Error('private provider diagnostic') })
  let count = 0
  const { rank, assist } = await open(t, '', async id => {
    if (++count === 2) ready.resolve()
    if (count <= 2) await release.promise
    if (id === 'T002') return assistChange('K002')
    if (id === 'T003') return { ...assistChange(id), summary: 'private diagnostic' }
    return id === 'T004' ? fallback : assistChange(id)
  })
  const pending = [assist('"K001"'), rank('"T002"')]
  await ready.promise
  const busy = await rank('"T003"').finally(() => release.resolve())
  assert.equal(busy.status, 429)
  assert.deepEqual(JSON.parse(busy.text), { error: 'busy' })
  const [ok, mismatch] = await Promise.all(pending)
  assert.equal(ok.status, 200)
  for (const failed of [mismatch, await rank('"T003"')]) {
    assert.equal(failed.status, 503)
    assert.deepEqual(JSON.parse(failed.text), { error: 'engine_unavailable' })
  }
  const response = await rank('"T004"')
  assert.equal(response.status, 200)
  const result = JSON.parse(response.text)
  assert.deepEqual(result, rankEvidence('T004', fallback))
  assert.equal(result.source, 'fallback')
  assert.equal(result.failure, 'unavailable')
  assert.doesNotMatch(response.text, /private|diagnostic/)
  assert.equal((await assist('"K005"')).status, 429)
  assert.equal(count, 4)
})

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
