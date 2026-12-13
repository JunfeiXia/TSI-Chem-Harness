// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { appendProject, compareProjectSnapshots, pilotBrief, pilotCaseIds, pilotDemo, pilotScopeKey,
  readPilotReview, readProject } from '../src/index.mjs'
import { pilotExample } from '../src/pilot.mjs'
import { exampleTimeline } from '../src/core/projects.mjs'
import { renderPilotReport } from '../src/workbench/pilot-report.mjs'
import { fingerprint } from '../src/core/transfer.mjs'

const examples = pilotExample().records
const get = path => JSON.parse(readFileSync(path, 'utf8'))
const cli = (...args) => JSON.parse(execFileSync(process.execPath,
  [fileURLToPath(new URL('../src/project-cli.mjs', import.meta.url)), ...args], { encoding: 'utf8', stdio: 'pipe' }))
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tsi-pilot-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function review(edit) {
  const [first, next] = structuredClone(examples)
  edit(next.input.pilot, next.input, first)
  return exampleTimeline([first, next]).records[1].pilotReview
}
const find = (report, reason) => report.findings.find(f => f.reason === reason)
function expectIssue(edit, reason, status = 'NEEDS_REVIEW') {
  const report = review(edit)
  assert.ok(find(report, reason), reason)
  assert.equal(report.status, status, reason)
  return find(report, reason)
}

test('a single lab version supports three distinct pilot scopes without authorization or evaluations', () => {
  const scopes = new Set()
  for (const [i, id] of pilotCaseIds.entries()) {
    const { snapshot, digest, ...r } = pilotDemo(id)
    assert.equal(snapshot.hash, examples[i + 1].hash)
    assert.equal(r.lab.hash, examples[0].hash)
    assert.equal(r.dossier.version, i + 1)
    assert.equal(r.status, ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT'][i])
    assert.equal(Object.keys(r.domains).length, 6)
    assert.equal(new Set(r.findings.map(f => f.id)).size, r.findings.length)
    assert.equal(digest, fingerprint(r))
    assert.equal(pilotBrief(id).digest, digest)
    assert.equal(r.authorized, false)
    assert.equal(r.humanEvaluation, null)
    assert.equal(r.simulatedReview, null)
    scopes.add(r.scope)
  }
  assert.equal(scopes.size, 3)
  assert.deepEqual(pilotBrief('PIL2').unresolved.map(x => x.reason).sort(), ['receipt_only', 'unverified_record'])
  const conflict = pilotDemo('PIL3')
  assert.deepEqual(conflict.findings.filter(f => f.status === 'BLOCK').map(f => f.domain).sort(),
    ['compliance', 'equipment', 'quality', 'schedule'])
  assert.ok(find(conflict, 'quality_outside').refs.includes('LB22'))
  assert.ok(find(conflict, 'shared_overbooked').refs.includes('RS1'))
  assert.throws(() => pilotDemo('PIL4'))
})

test('a candidate must bind a previous lab snapshot, compatible route and exact engineering revision', () => {
  for (const edit of [
    p => { p.lab.version = 2 }, p => { p.lab.hash = '1'.repeat(64) },
    (_, i) => { i.request.dossier.hash = '2'.repeat(64) }, (_, i) => { i.request.dossier = null },
    (_, i) => { i.request.line = 'L2' }, (_, i) => { i.request.routeVersion++ },
    (_, i) => { i.request.processVersion++ }, (_, i) => { i.request.spec = 'Q7' },
    (_, i) => { i.project.id = 'PJ9' }, (_, i) => { i.contract = 'tsi.project/2' },
    (_, i) => { i.request.stage = 'lab' }, (_, i) => { i.lab = {} }, p => { p.authorized = true }
  ]) assert.throws(() => review(edit))
  assert.throws(() => pilotScopeKey(examples[0].input))
})

test('a newer lab record or a withdrawal at the last day prevents reuse without altering history', () => {
  const [lab, first, next] = structuredClone(examples)
  const updated = structuredClone(lab)
  updated.input.request.asOf = '2026-11-21'
  updated.input.sources[0].withdrawnOn = next.input.request.end
  const { records } = exampleTimeline([lab, first, updated, next])
  assert.equal(records[1].pilotReview.status, 'REVIEWABLE')
  const report = records[3].pilotReview
  assert.ok(find(report, 'lab_superseded'))
  assert.ok(find(report, 'lab_window_gap').refs.includes(updated.input.sources[0].id))
  assert.equal(report.domains.handoff, 'NEEDS_REVIEW')
})

test('a later lab decision cannot substantiate an earlier pilot window', () => {
  const [lab, next] = structuredClone(examples)
  lab.input.request.asOf = '2026-12-02'
  next.input.request.asOf = '2026-12-03'
  next.input.pilot.lab.hash = exampleTimeline([lab]).records[0].hash
  const { quality, plan, compliance } = next.input.pilot
  for (const row of [quality, plan, ...compliance]) row.scope = pilotScopeKey(next.input)
  const r = exampleTimeline([lab, next]).records[1].pilotReview
  assert.deepEqual(r.findings.filter(f => f.status !== 'PASS').map(f => f.reason), ['lab_not_ready_at_start'])
  assert.equal(r.status, 'NEEDS_REVIEW')
})

test('scope binds the request and both references, never automatically renews plan, quality or proof', () => {
  for (const edit of [
    i => { i.request.id = 'RQ81' }, i => { i.request.operator = 'O2' },
    i => { i.request.contractor = 'K5' }, i => { i.request.scale.amount = '166' }
  ]) {
    const r = review((p, input) => edit(input))
    assert.equal(r.findings.filter(f => f.reason === 'scope_changed').length, 7)
    assert.equal(r.findings.filter(f => f.reason === 'not_assessed').length, 4)
    assert.equal(r.status, 'NEEDS_REVIEW')
  }
  const [lab, next] = structuredClone(examples)
  const changed = structuredClone(next)
  changed.input.pilot.plan.capacity++
  assert.throws(() => exampleTimeline([lab, next, changed]), /新建请求/)
})

test('mapping checks completeness, upstream links, unique ports and target mass', () => {
  expectIssue(p => p.mapping.pop(), 'incomplete_mapping')
  expectIssue(p => p.mapping[0].ports.pop(), 'incomplete_mapping')
  expectIssue(p => { p.mapping[0].ports[0].material = 'M2' }, 'material_mismatch')
  expectIssue(p => {
    const [left, right] = p.mapping[2].ports
    ;[left.use, right.use] = [right.use, left.use]
  }, 'material_mismatch')
  expectIssue((p, i) => { i.request.scale.unit = 'L' }, 'scale_mismatch')
  const r = review((p, i) => { i.request.scale = { amount: '0.165', unit: 'kg' } })
  assert.ok(find(r, 'scale_matched'))
  for (const edit of [
    p => { p.mapping[0].labStep = 'S2' }, p => { p.mapping[0].id = 'T9' },
    p => { p.mapping[0].ports[1].port = 'I1' }, p => { p.mapping[0].ports[0].use = 'N7' }
  ]) assert.throws(() => review(edit))
})

test('quality compares batch values on a common analytical basis at exact closed bounds', () => {
  expectIssue(p => { p.quality = null }, 'quality_missing')
  expectIssue(p => { p.quality.methodVersion++ }, 'quality_mismatch')
  expectIssue(p => { p.quality.step = 'T1' }, 'quality_mismatch')
  assert.equal(review(p => { p.quality.min = '80.3'; p.quality.max = '82.4' }).status, 'REVIEWABLE')
  const issue = expectIssue(p => { p.quality.min = '80.300001' }, 'quality_outside', 'CONFLICT')
  assert.ok(issue.refs.includes('LB22'))
  for (const min of ['1e1', '80.0000001', '84', '-1', 80]) assert.throws(() => review(p => { p.quality.min = min }))
})

test('schedule keeps partial knowledge, detects closed-slot collisions and rejects stale assignments', () => {
  expectIssue(p => { p.plan = null }, 'plan_missing')
  expectIssue(p => { p.plan.state = 'withdrawn' }, 'plan_withdrawn')
  expectIssue(p => { p.plan.state = 'rejected' }, 'plan_rejected', 'CONFLICT')
  expectIssue(p => { p.plan.tasks[0].asset = 'A7' }, 'asset_mismatch')
  expectIssue(p => { p.plan.tasks[2].end++ }, 'incomplete_assignments')
  expectIssue(p => { p.plan.tasks[2].start = 3 }, 'precedence_conflict', 'CONFLICT')
  expectIssue(p => { p.plan.tasks.pop(); p.plan.reservations[0].load = 5 }, 'shared_overbooked', 'CONFLICT')
  for (const v of [0, 1.5, 100000000, '2']) assert.throws(() => review(p => { p.plan.capacity = v }))
})

test('five proof obligations distinguish missing, partial, ambiguous, excluded and denied evidence', () => {
  expectIssue(p => { p.compliance = [] }, 'missing_record')
  expectIssue(p => { p.compliance[0].state = 'withdrawn' }, 'withdrawn_proof')
  expectIssue(p => { p.compliance[0].applicability = 'not_applicable' }, 'applicability_unconfirmed')
  const allowed = review(p => { p.compliance.find(c => c.item === 'offsiteWaste').applicability = 'not_applicable' })
  assert.ok(find(allowed, 'documented_exclusion'))
  assert.equal(allowed.status, 'REVIEWABLE')
  assert.equal(expectIssue(p => { p.compliance[0].until = '2026-12-01' }, 'incomplete_window').status, 'CONDITIONAL')
  expectIssue(p => { p.compliance[0].until = '2026-11-30' }, 'outside_or_missing_window')
  expectIssue(p => p.compliance.push({ ...p.compliance[0], ref: 'CP6' }), 'ambiguous_records')
  expectIssue(p => p.compliance.push({ ...p.compliance[0], ref: 'CP6', state: 'rejected' }), 'explicit_rejection', 'CONFLICT')
  assert.throws(() => review(p => { p.compliance[0].ref = p.plan.ref }))
})

test('CLI and library replay the same chain, export read-only reports and detect modified history', t => {
  const dir = temp(t)
  const demo = join(dir, 'demo'), root = join(demo, 'store')
  const receipts = cli('pilot-demo', demo)
  assert.deepEqual(receipts.map(x => x.hash), examples.map(x => x.hash))
  assert.equal(cli('pilot-scope', join(demo, 'V2.json')).scope, pilotDemo('PIL1').scope)
  const diff = compareProjectSnapshots(root, 'PJ4', 2, 4)
  assert.equal(diff.before.pilot.status, 'REVIEWABLE')
  assert.equal(diff.after.pilot.status, 'CONFLICT')
  assert.ok(diff.changes.includes('pilot.plan'))
  assert.throws(() => readPilotReview(root, 'PJ4', 1))
  assert.throws(() => readPilotReview(root, 'PJ4', 5))
  const json = join(dir, 'review.json'), html = join(dir, 'review.html')
  cli('review', root, 'PJ4', '3', json)
  assert.deepEqual(get(json), pilotDemo('PIL2'))
  assert.throws(() => cli('review', root, 'PJ4', '4', json))
  assert.throws(() => cli('review', root, 'PJ4', '3.0'))
  cli('pilot', 'PIL3', html)
  const r = readPilotReview(root, 'PJ4')
  const page = readFileSync(html, 'utf8')
  assert.equal(page, renderPilotReport(r))
  assert.ok(page.includes(r.digest) && page.includes('LB22'))
  r.project.name = '<script>1</script>'
  assert.ok(renderPilotReport(r).includes('&lt;script&gt;'))
  assert.doesNotMatch(renderPilotReport(r), /<script/i)
  const head = readProject(root, 'PJ4')
  assert.equal(appendProject(root, head.input, head.hash).created, false)
  assert.throws(() => appendProject(root, head.input, receipts[1].hash))
  const file = join(root, 'project-PJ4', '00000004.json')
  const modified = get(file)
  modified.pilotReview.status = 'REVIEWABLE'
  const { hash, ...body } = modified
  writeFileSync(file, JSON.stringify({ ...body, hash: fingerprint(body) }))
  assert.throws(() => readPilotReview(root, 'PJ4', 2), /快照链/)
})
