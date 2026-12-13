// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildTransferPackage, comparePilotReviews, impactBrief, impactCaseIds, impactDemo, pilotDemo,
  pilotScopeKey, verifyTransferPackage } from '../src/index.mjs'
import { impactExample } from '../src/impact.mjs'
import { pilotImpact } from '../src/core/pilot-impact.mjs'
import { exampleTimeline } from '../src/core/projects.mjs'
import { buildRevision } from '../src/core/revisions.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { reviewDossier } from '../src/intake.mjs'

const cli = (...args) => JSON.parse(execFileSync(process.execPath,
  [fileURLToPath(new URL('../src/project-cli.mjs', import.meta.url)), ...args], { encoding: 'utf8', stdio: 'pipe' }))
const dir = mkdtempSync(join(tmpdir(), 'tsi-impact-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const demo = join(dir, 'demo'), store = join(demo, 'store')
const receipts = cli('impact-demo', demo)
const records = impactExample().records
const bundle = buildTransferPackage(store, 'PJ4', 2, 7)
const check = (r, id) => r.checks.find(c => c.id === id)

function derived(version, edit) {
  const prev = records[version - 1]
  const { input } = structuredClone(prev)
  const tables = structuredClone(prev.revision.report.tables)
  input.request.id = 'RQ90'
  edit(input.pilot, tables, input.request)
  const recordedAt = '2026-11-28T08:00:00.000Z'
  const revision = buildRevision(reviewDossier({ contract: 'tsi.intake/1', tables }), prev.revision, recordedAt)
  input.request.dossier = { id: revision.dossierId, version: revision.version, hash: revision.hash }
  const pilot = input.pilot
  const scope = pilotScopeKey(input)
  for (const row of [pilot.plan, pilot.quality, ...pilot.compliance].filter(Boolean)) row.scope = scope
  const { records: next } = exampleTimeline([...records.slice(0, version), { input, revision, recordedAt }])
  return next.at(-1)
}

test('public comparisons correspond to the CLI store, with unchanged original pilot snapshots', () => {
  assert.equal(receipts.length, 7)
  assert.deepEqual(receipts.map(r => r.hash), records.map(r => r.hash))
  assert.equal(records[3].hash, pilotDemo('PIL3').snapshot.hash)
  for (const [i, id] of impactCaseIds.entries()) {
    const actual = comparePilotReviews(store, 'PJ4', i + 2, i + 3)
    assert.deepEqual(actual, impactDemo(id))
    const { digest, ...body } = actual
    assert.equal(digest, fingerprint(body))
    assert.equal(impactBrief(id).digest, digest)
    assert.equal(body.comparable, true)
    for (const summary of [body.gaps, body.evidence]) {
      assert.equal(Object.values(summary).reduce((n, c) => n + c), body.checks.length)
    }
    assert.equal(body.humanEvaluation, null)
    assert.equal(body.simulatedReview, null)
    assert.equal(body.authorized, false)
  }
  const mutated = impactDemo('IMP1')
  mutated.checks[0].after.refs.pop()
  assert.notDeepEqual(mutated, impactDemo('IMP1'))
})

test('withdrawal, receipt, new conflict and correction are separate decisions', () => {
  const changed = impactDemo('IMP1')
  assert.deepEqual(changed.directSteps, ['T1', 'T2', 'T3'])
  assert.equal(check(changed, 'equipment.dossier.equipment.inspection.T2').disposition, 'invalidated')
  assert.equal(check(changed, 'compliance.installation').disposition, 'recheck')
  assert.equal(impactDemo('IMP2').gaps.opened, 4)
  assert.equal(impactDemo('IMP2').gaps.resolved, 2)
  const fixed = impactDemo('IMP3')
  assert.equal(fixed.gaps.resolved, 4)
  assert.equal(fixed.after.status, 'REVIEWABLE')
  assert.ok(fixed.changes.some(c => c.kind === 'quality' && c.fields.includes('min')))
  const n = derived(3, p => { p.compliance[1].state = 'withdrawn' })
  const persisted = pilotImpact(records[2], n)
  assert.equal(persisted.gaps.persistent, 2)
  assert.equal(check(persisted, 'compliance.installation').gap, 'persistent')
  assert.equal(check(persisted, 'compliance.installation').disposition, 'invalidated')
})

test('supplier impact follows lot consumers and preserves the unrelated branch', () => {
  const changed = impactDemo('IMP4')
  assert.deepEqual(changed.directSteps, ['T2'])
  assert.deepEqual(changed.downstreamSteps, ['T3'])
  assert.deepEqual(changed.affectedSteps, ['T2', 'T3'])
  assert.equal(changed.gaps.opened, 4)
  const fix = impactDemo('IMP5')
  assert.equal(fix.gaps.resolved, 4)
  assert.equal(fix.gaps.removed, 0)
  assert.ok(changed.changes.some(c => c.kind === 'sources' && c.ref === 'X2' && c.fields.includes('supplier')))
  for (const r of [changed, fix]) {
    assert.equal(check(r, 'equipment.dossier.equipment.fit.T1').disposition, 'inherited')
    assert.equal(check(r, 'equipment.dossier.equipment.fit.T3').disposition,
      r === fix ? 'refreshed' : 'invalidated')
  }
})

test('task-only changes and disputed shared lots propagate to the appropriate steps', () => {
  const task = derived(2, p => { p.plan.tasks[1].asset = 'A9' })
  const r = pilotImpact(records[1], task)
  assert.deepEqual(r.directSteps, ['T2'])
  assert.deepEqual(r.downstreamSteps, ['T3'])
  assert.equal(check(r, 'schedule.binding').gap, 'opened')
  const fixed = structuredClone(records[1])
  fixed.version = task.version + 1
  const repair = pilotImpact(task, fixed)
  assert.equal(check(repair, 'schedule.binding').gap, 'removed')
  assert.equal(check(repair, 'schedule.tasks').gap, 'resolved')
  const shared = derived(2, (p, t) => {
    t.uses[0].amount = '61'
    t.steps[0].residue = '6'
  })
  const allocation = pilotImpact(records[1], shared)
  assert.deepEqual(allocation.directSteps, ['T1', 'T2'])
  assert.deepEqual(allocation.downstreamSteps, ['T3'])
})

test('scope-only changes never imply a material edit or renewal of missing evidence', () => {
  const next = derived(2, p => { p.quality = null; p.plan.state = 'withdrawn'; p.compliance = [] })
  const diff = pilotImpact(records[1], next)
  assert.deepEqual(diff.affectedSteps, [])
  assert.equal(diff.after.status, 'NEEDS_REVIEW')
  assert.equal(check(diff, 'schedule.shared').after.reason, 'not_assessed')
  assert.equal(check(diff, 'quality.target').disposition, 'recheck')
  assert.equal(check(diff, 'compliance.risk').gap, 'opened')
  assert.equal(check(diff, 'schedule.plan').disposition, 'invalidated')
  const removed = derived(2, p => { p.plan = null })
  assert.deepEqual(pilotImpact(records[1], removed).directSteps, ['T1', 'T2', 'T3'])
})

test('different logical routes or dossier identities cannot resolve a gap using matching text IDs', () => {
  for (const mutate of [r => { r.routeVersion++ }, r => { r.dossier.id = 'E2' }]) {
    const other = structuredClone(records[4])
    mutate(other.input.request)
    const diff = pilotImpact(records[3], other)
    assert.equal(diff.comparable, false)
    assert.equal(diff.evidence.inherited, 0)
    assert.equal(diff.gaps.resolved, 0)
    assert.equal(diff.gaps.removed, 4)
    assert.deepEqual(diff.affectedSteps, ['T1', 'T2', 'T3'])
    assert.ok(diff.checks.every(c => !c.before || !c.after))
  }
})

test('selecting a lab, non-existent or non-forward version is rejected', () => {
  for (const args of [[2, 2], [4, 2], [1, 3], [0, 2], [2, 8], ['2', 3], [3.1, 5]]) {
    for (const fn of [comparePilotReviews, buildTransferPackage]) assert.throws(() => fn(store, 'PJ4', ...args))
  }
  assert.throws(() => impactDemo('IMP6'))
  assert.throws(() => comparePilotReviews(store, 'PJ5', 2, 3))
})

test('a bundle keeps the full history through the endpoint, without leaking subsequent revisions', () => {
  const trimmed = buildTransferPackage(store, 'PJ4', 3, 5)
  assert.equal(trimmed.history.length, 5)
  assert.equal(trimmed.handoffs.length, 1)
  assert.deepEqual(trimmed.handoffs[0].snapshot, trimmed.impact.before.lab)
  assert.equal(trimmed.manifest[0].sources[0].digest, fingerprint(records[0].input.sources[0]))
  assert.equal(trimmed.timeline.length, 2)
  assert.ok(!JSON.stringify(trimmed).includes(records[5].hash))
  assert.deepEqual(trimmed.impact, comparePilotReviews(store, 'PJ4', 3, 5))
  assert.equal(verifyTransferPackage(trimmed).pinned, false)
  assert.equal(verifyTransferPackage(trimmed, trimmed.digest).pinned, true)
  assert.throws(() => verifyTransferPackage(trimmed, bundle.digest))
  assert.throws(() => verifyTransferPackage(trimmed, null))
})

test('matching endpoints do not conceal intermediate conflicts and reopened gaps', () => {
  assert.equal(bundle.impact.before.status, 'REVIEWABLE')
  assert.equal(bundle.impact.after.status, 'REVIEWABLE')
  assert.equal(bundle.impact.gaps.opened, 0)
  assert.equal(bundle.timeline.length, 5)
  for (const [i, id] of impactCaseIds.entries()) {
    assert.equal(bundle.timeline[i].digest, impactDemo(id).digest)
  }
  assert.equal(bundle.timeline[1].afterStatus, 'CONFLICT')
  assert.equal(bundle.timeline[3].gaps.opened, 4)
  assert.equal(bundle.timeline[4].gaps.resolved, 4)
})

test('recomputing an outer checksum cannot mask changed reports, records or invented approvals', () => {
  for (const edit of [
    p => { p.authorized = true }, p => { p.simulatedReview = 0 }, p => { p.humanEvaluation = {} },
    p => { p.history.shift() }, p => { p.history[1].parent = '0'.repeat(64) },
    p => { p.history[0].input.sources[0].content += '!' }, p => { p.history[1].revision.report.tables.steps.pop() },
    p => { p.history[2].pilotReview.status = 'REVIEWABLE' }, p => { p.impact.checks.pop() },
    p => { p.manifest[1].proofs.pop() }, p => { p.timeline.reverse() }, p => { p.handoffs[0].batches.pop() },
    p => { p.history[5].input.pilot.plan.capacity++ }, p => { p.projectId = 'PJ2' }
  ]) {
    const { digest, ...body } = structuredClone(bundle)
    edit(body)
    assert.throws(() => verifyTransferPackage({ ...body, digest: fingerprint(body) }), /校验失败/)
  }
})

test('API validates data without invoking user-supplied accessors', () => {
  let called = false
  const tamper = structuredClone(bundle)
  Object.defineProperty(tamper.history[0], 'engine', { get() { called = true; return 'x' } })
  assert.throws(() => verifyTransferPackage(tamper))
  assert.throws(() => verifyTransferPackage(new Proxy(bundle, { ownKeys() { called = true; return [] } })))
  assert.equal(called, false)
})

test('CLI exports a replayable package once and refuses duplicate JSON fields, wrong pins and overwrites', () => {
  const file = join(dir, 'transfer.json'), out = join(dir, 'impact.json')
  const saved = cli('bundle', store, 'PJ4', '2', '7', file)
  assert.equal(saved.digest, bundle.digest)
  assert.equal(cli('verify-bundle', file, saved.digest).verified, true)
  assert.equal(cli('verify-bundle', file).pinned, false)
  assert.throws(() => cli('verify-bundle', file, '0'.repeat(64)))
  assert.throws(() => cli('bundle', store, 'PJ4', '2', '7', file))
  assert.throws(() => cli('bundle', store, 'PJ4', '2', '7', join(store, 'project-PJ4', 'report.json')))
  cli('impact', store, 'PJ4', '5', '6', out)
  assert.deepEqual(JSON.parse(readFileSync(out)), cli('impact-case', 'IMP4'))
  assert.throws(() => cli('impact-case', 'IMP4', out))
  const text = readFileSync(file, 'utf8')
  writeFileSync(file, text.replace('{', '{"authorized":true,'))
  assert.throws(() => cli('verify-bundle', file))
})

test('local replay validates the whole journal while a previously exported package stands alone', () => {
  const copy = join(dir, 'second')
  cli('impact-demo', copy)
  const root = join(copy, 'store')
  const pack = buildTransferPackage(root, 'PJ4', 2, 3)
  writeFileSync(join(root, 'project-PJ4', '00000007.json'), '{}')
  assert.throws(() => comparePilotReviews(root, 'PJ4', 2, 3))
  assert.throws(() => buildTransferPackage(root, 'PJ4', 2, 3))
  assert.equal(verifyTransferPackage(pack, pack.digest).verified, true)
})
