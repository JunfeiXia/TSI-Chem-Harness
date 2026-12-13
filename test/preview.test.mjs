// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { createWorkbenchServer } from '../src/workbench/server.mjs'
import example from '../src/providers/dossier-example.json' with { type: 'json' }
import { reviewDossier } from '../src/intake.mjs'
import { diffDossiers } from '../src/core/revisions.mjs'

const encode = (format, data) => [format, Buffer.from(data).toString('base64')]
const json = value => encode('json', JSON.stringify(value))
const excel = name => encode('xlsx', readFileSync(new URL('../templates/' + name, import.meta.url)))
const good = json(example)
const valid = JSON.stringify([good, good])

async function open(t) {
  const server = createWorkbenchServer('')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const { port } = server.address()
  const host = '127.0.0.1'
  function start(method, path, headers) {
    const { promise, resolve, reject } = Promise.withResolvers()
    const req = request({ host, port, method, path, headers, agent: false }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }))
      res.on('error', reject)
    })
    req.on('error', reject)
    return { req, promise }
  }
  const page = start('GET', '/', {})
  page.req.end()
  const token = (await page.promise).text.match(/<meta name="tsi-token" content="([a-f0-9]{64})">/)[1]
  const headers = { 'content-type': 'application/json', origin: 'http://' + host + ':' + port, 'x-tsi-token': token }
  const pending = () => start('POST', '/api/dossier', headers)
  async function post(body, overrides, path = '/api/dossier') {
    const { req, promise } = start('POST', path, { ...headers, ...overrides })
    req.end(body)
    const res = await promise
    assert.equal(res.headers['cache-control'], 'no-store')
    return { status: res.status, data: JSON.parse(res.text) }
  }
  return { post, pending, server }
}

test('workbench compares only two posted files, never a location or stored revision', async t => {
  const { post, pending, server } = await open(t)
  await t.test('JSON and actual XLSX imports reproduce complete results in both directions', async () => {
    const changed = structuredClone(example)
    changed.tables.sources[1].supplier = 'V3'
    const before = reviewDossier(example)
    const after = reviewDossier(changed)
    const workbook = excel('example.xlsx')
    assert.deepEqual(await post(JSON.stringify([workbook, json(changed)])), {
      status: 200, data: { before, after, diff: diffDossiers(before, after) }
    })
    const reply = await post(JSON.stringify([json(changed), workbook]))
    assert.deepEqual(reply.data.diff, diffDossiers(after, before))
    assert.equal(reply.data.diff.authorized, false)
    const same = await post(JSON.stringify([good, workbook]))
    assert.deepEqual(same.data.diff.changes, [])
    assert.deepEqual(same.data.diff.findings, [])
  })

  await t.test('host, origin, token, content type and closed tuple guard the byte reader', async () => {
    for (const h of [{ host: 'other' }, { origin: 'null' }, { 'x-tsi-token': 'wrong' }]) {
      assert.equal((await post(valid, h)).status, 403)
    }
    assert.equal((await post(valid, { 'content-type': 'text/plain' })).status, 415)
    assert.equal((await post(valid, {}, '/api/dossier?path=input')).status, 404)
    assert.equal((await post(valid, {}, '/api/match')).status, 413)
    for (const value of [[], [good], [good, good, good], { path: 'hidden' },
      [good, ['csv', 'AQ==']], [good, ['xlsx', 12]], [good, [...good, 'hidden']]]) {
      assert.deepEqual(await post(JSON.stringify(value)), { status: 400, data: { error: 'invalid_request' } })
    }
    for (const body of ['{', Buffer.from([0xff])]) assert.equal((await post(body)).status, 400)
    for (const b64 of ['', '../hidden', 'AQ== ', 'AQ--', 'Zg']) {
      const reply = await post(JSON.stringify([['json', b64], good]))
      assert.equal(reply.status, 400)
      assert.equal(reply.data.index, 0)
      assert.equal(reply.data.error, 'invalid_dossier')
    }
  })

  await t.test('rejected entries retain positions but disclose no confidential values or partner report', async () => {
    const changed = structuredClone(example)
    changed.tables.sources[1].supplier = 'hidden-vendor'
    const invalid = await post(JSON.stringify([good, json(changed)]))
    assert.equal(invalid.status, 400)
    assert.equal(invalid.data.index, 1)
    assert.equal(invalid.data.error, 'invalid_dossier')
    assert.match(invalid.data.message, /供应商/)
    assert.doesNotMatch(JSON.stringify(invalid.data), /hidden-vendor|tables|digest/)
    const empty = await post(JSON.stringify([excel('template.xlsx'), good]))
    assert.equal(empty.status, 400)
    assert.equal(empty.data.index, 0)
    assert.match(empty.data.message, /申请/)
    const other = structuredClone(example)
    for (const patch of [{ dossierId: 'E2' }, { dossierId: 'E1', kind: 'deidentified', authorizationRef: 'A1' }]) {
      Object.assign(other.tables.scope[0], patch)
      assert.deepEqual(await post(JSON.stringify([good, json(other)])),
        { status: 400, data: { error: 'incompatible' } })
    }
  })

  await t.test('the byte limit applies per file, including base64 padding', async () => {
    const size = 4 * 1024 * 1024
    const data = Buffer.alloc(size + 1, 32)
    data.write(JSON.stringify(example))
    assert.equal((await post(JSON.stringify([encode('json', data), good]))).status, 413)
    assert.equal((await post(JSON.stringify([encode('json', data.subarray(0, size)), good]))).status, 200)
    assert.equal((await post('[]', { 'content-length': String(16 * 1024 * 1024) })).status, 413)
  })

  await t.test('two open comparisons occupy both slots, release them and leave the server responsive', async () => {
    const ready = Promise.withResolvers()
    let count = 0
    const started = () => { if (++count === 2) ready.resolve() }
    server.on('request', started)
    const pair = [pending(), pending()]
    try {
      for (const { req } of pair) req.write(valid.slice(0, 1))
      await ready.promise
      assert.deepEqual(await post(valid), { status: 429, data: { error: 'busy' } })
    } finally {
      server.off('request', started)
      for (const { req } of pair) req.end(valid.slice(1))
    }
    const results = await Promise.all(pair.map(p => p.promise))
    assert.deepEqual(results.map(r => r.status), [200, 200])
    assert.equal((await post(valid)).status, 200)
  })
})
