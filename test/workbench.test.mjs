// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import { compareRoutes, targetIds, routeModes, routeSites } from '../src/index.mjs'
import { buildPage } from '../src/workbench/page.mjs'

test('the standalone document is self-contained and independent of a server instance', () => {
  const html = buildPage()
  assert.match(html, /connect-src 'none'/)
  assert.match(html, /name="tsi-token" content=""/)
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+stylesheet|TSI_ORD_SOURCE|TSI_ORD_SUMMARY/)
  assert.equal(html.match(/<script/g).length, 2)
  assert.doesNotThrow(() => new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1]))
  assert.throws(() => buildPage('"><script>'), TypeError)
  assert.ok(buildPage('instance').includes('content="instance"'))
  assert.equal(buildPage(), html)
})

test('every selectable view reproduces core scores, source records and digest', () => {
  const json = buildPage().match(/id="data">([\s\S]*?)<\/script>/)[1]
  assert.ok(!json.includes('<'))
  const { catalog, reports } = JSON.parse(json)
  assert.deepEqual(catalog.targets.map(t => t.id), targetIds)
  for (const id of targetIds) for (const site of routeSites) {
    const { header, routes, modes, exercises } = reports[id][site]
    for (const route of routes) {
      const { records } = exercises[route.id]
      const refs = route.evidence.flatMap(c => c.sourceRefs)
      assert.deepEqual(Object.keys(records).sort(), refs.sort())
      for (const [ref, record] of Object.entries(records)) {
        assert.equal(record.ref ?? record.specRef ?? record.review.ref, ref)
      }
    }
    for (const mode of routeModes) {
      const { scores, options, weights, ranking, digest } = modes[mode]
      const result = { ...header, options, weights, routes: routes.map(r => ({ ...r, score: scores[r.id] })), ranking }
      assert.equal(createHash('sha256').update(JSON.stringify(result)).digest('hex'), digest)
      assert.deepEqual({ ...result, digest }, compareRoutes(id, { mode, site }))
    }
  }
})

test('CLI exports a new HTML file and refuses overwrites and malformed flags', t => {
  const dir = mkdtempSync(join(tmpdir(), 'tsi-export-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'review.html')
  const cli = fileURLToPath(new URL('../src/workbench/cli.mjs', import.meta.url))
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { timeout: 10000 })
  assert.equal(run('--export', file).status, 0)
  assert.notEqual(run('--export', file).status, 0)
  assert.equal(readFileSync(file, 'utf8'), buildPage())
  assert.equal(run('--port', '65536').status, 2)
  assert.equal(run('--export', join(dir, 'unrelated.txt')).status, 2)
})
