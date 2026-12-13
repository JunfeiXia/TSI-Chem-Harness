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
import { knowledgeLinks } from '../src/core/knowledge-links.mjs'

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
  assert.equal(data.focusSnapshot.requests,24)
  assert.equal(data.focusSnapshot.arms.anchored.guarded.hits,33)
  assert.equal(data.performanceSnapshot.serial.resultDigest,data.performanceSnapshot.parallel.resultDigest)
  for (const summary of [data.strategySnapshot, data.stressSnapshot, data.focusSnapshot, data.performanceSnapshot]) {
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
  const { knowledge: { examples, linkIndex, ...cards }, liveAssist } = JSON.parse(json)
  assert.ok(linkIndex.length)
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

test('offline paths round-trip all public reports and stay separate from ranking and card exports', async () => {
  const html = buildPage()
  const nodes = { data:{ textContent:html.match(/id="data">([\s\S]*?)<\/script>/)[1] } }
  const document = {
    getElementById:id => nodes[id] ??= {},
    querySelector:key => key === 'meta[name=tsi-token]' ? {content:''} : null,
    addEventListener() {}
  }
  const js = html.match(/<script>([\s\S]*?)<\/script>/)[1]
  const files = {}
  const ui = new Script(js + '\n;saveRevisionFile = save; ({kbAssociation,kb,act,render,knowledge})')
    .runInNewContext({ document, window:document, location:{hash:'#knowledge/K001'},
      save:(name, data) => { files[name] = JSON.parse(data) } })
  const { examples, linkIndex } = ui.knowledge
  let raw = 0
  let packed = Buffer.byteLength(JSON.stringify(linkIndex))
  for (const [id, {ranking,paths}] of Object.entries(examples)) {
    const json = JSON.stringify(knowledgeLinks(id))
    assert.equal(JSON.stringify(ui.kbAssociation(id)), json)
    raw += Buffer.byteLength(json)
    packed += Buffer.byteLength(JSON.stringify(paths))
    const refs = new Set(ranking.ranked.map(r => r.ref))
    for (const r of ranking.ranked) {
      assert.ok(Number.isInteger(r.focusScore))
      assert.ok(r.anchors.every(ref => refs.has(ref) && ref !== r.ref))
    }
  }
  assert.ok(packed < raw / 3)

  const page = () => nodes.main.innerHTML
  const act = name => ui.act('kb/' + name)
  assert.match(page(), /P4\.12 第 1 位 · P4\.11 第/)
  assert.match(page(), /重点核对 \+1 分/)
  assert.match(page(), /kb-anchors[\s\S]*kb\/ref:Y2[\s\S]*可能记录冲突/)
  assert.match(page(), /data-revision="current"[\s\S]*批号 <code>B7<\/code>/)
  await act('path:3')
  await act('ref:T2')
  assert.match(page(), /<h2>[^<]*T2<\/h2>/)
  assert.match(page(), /<option [^>]*selected>[^<]*X2 → N4 → T2 → N6 → T3/)
  await act('revision:historical')
  assert.match(page(), /上版路径[\s\S]*data-revision="historical"/)
  await act('pick:' + examples.K001.ranking.ranked.findIndex(r => r.ref === 'Z2'))
  assert.match(page(), /kb-excluded">当前排除 · 身份或范围不符/)
  assert.doesNotMatch(page(), /class="kb-path"/)
  await act('revision:historical')
  assert.match(page(), /批号 <code>B2<\/code>[\s\S]*kb\/open:MAT-03/)
  await act('open:MAT-03')
  assert.match(page(), /原料 \/ MAT-03 · v/)
  await act('export')
  assert.deepEqual(files['TSI-knowledge.json'], knowledgeCatalog())
  await act('rank')
  assert.match(page(), /data-revision="historical"/)
  await act('links-export')
  await act('export')
  assert.deepEqual(files['TSI-knowledge-links-K001.json'], knowledgeLinks('K001'))
  assert.deepEqual(files['TSI-rank-K001.json'], rankEvidence('K001'))

  await act('case:T038')
  assert.match(page(), /kb-anchors[\s\S]*kb\/ref:C2[\s\S]*kb\/ref:D2/)
  await act('ref:C2')
  assert.match(page(), /kb-excluded">当前排除/)
  ui.kb.response = { ...examples.T038.ranking, source:'fallback', failure:'prefix_changed' }
  ui.render()
  assert.match(page(), /已完整保留 P4\.12 本地排序/)
  await act('local')
  assert.doesNotMatch(page(), /已完整保留/)
  await act('case:K072')
  await act('ref:I4')
  assert.match(page(), /kb-excluded">当前排除 · 多份原件无法唯一归属/)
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
