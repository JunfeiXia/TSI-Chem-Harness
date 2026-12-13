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
import { caseReview, challengeIds, knowledgeCatalog, rankEvidence, trialIds, trialReview } from '../src/index.mjs'
import { buildPage } from '../src/workbench/page.mjs'
import { autoBenchmark } from '../src/core/auto-benchmark.mjs'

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
  const data = JSON.parse(html.match(/id="data">([\s\S]*?)<\/script>/)[1])
  assert.deepEqual(data.trial, autoBenchmark())
  assert.equal(data.strategySnapshot.requests, 18)
  assert.equal(data.strategySnapshot.allModel, 5)
  assert.equal(data.stressSnapshot.rankCalls, 12288)
  assert.equal(data.stressSnapshot.passed, true)
  for (const summary of [data.strategySnapshot, data.stressSnapshot]) {
    assert.equal(summary.humanEvaluation, null)
    assert.equal(summary.simulatedReview, null)
    assert.equal(summary.authorized, false)
  }
  assert.equal(data.batch.card.simulatedReview, null)
  assert.ok(data.batch.card.rows.every(row => row.dual === null))
  assert.doesNotMatch(html, /TSI-trial-control|trial-wins">|等待独立答卷/)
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

test('offline evidence and cards reproduce only the public cases, including removed records', () => {
  const json = buildPage().match(/id="data">([\s\S]*?)<\/script>/)[1]
  const { knowledge: { examples, ...cards }, liveAssist } = JSON.parse(json)
  assert.equal(liveAssist, false)
  assert.deepEqual(cards, knowledgeCatalog())
  assert.deepEqual(Object.keys(examples), [...challengeIds(), ...trialIds()])
  const records = report => new Map(Object.values(report.tables).flat().map(({ ref, reviewer, ...row }) => [ref, row]))
  for (const [id, { ranking, originals }] of Object.entries(examples)) {
    const review = id.startsWith('T') ? trialReview(id) : caseReview(id)
    const before = records(review.before)
    const after = records(review.after)
    assert.deepEqual(ranking, rankEvidence(id))
    assert.equal(Object.keys(originals).length, ranking.ranked.length)
    for (const { ref, kind } of ranking.ranked) {
      const [old, current] = originals[ref]
      assert.deepEqual(kind === 'same' ? current : old, before.get(ref) ?? null)
      assert.deepEqual(current, after.get(ref) ?? null)
    }
  }
})

test('CLI exports a new HTML file and refuses overwrites and malformed flags', t => {
  const dir = mkdtempSync(join(tmpdir(), 'tsi-export-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'review.html')
  const cli = fileURLToPath(new URL('../src/workbench/cli.mjs', import.meta.url))
  const run = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], { timeout: 30000 })
    assert.ifError(result.error)
    return result
  }
  assert.equal(run('--export', file).status, 0)
  assert.equal(run('--export', file).status, 1)
  assert.equal(readFileSync(file, 'utf8'), buildPage())
  assert.equal(run('--port', '65536').status, 2)
  assert.equal(run('--export', join(dir, 'unrelated.txt')).status, 2)
})
