// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { lineageDemo, lineageFixture, lineageScenarios, reviewLineage } from '../src/index.mjs'
import { subjectDigest } from '../src/core/ledger.mjs'

const get = (report, id) => report.findings.find(f => f.id === 'lineage.' + id)
const reasons = b => reviewLineage(b).gaps.map(g => g.reason)

test('eight synthetic scenarios give attributed, non-authorizing reports', () => {
  const expected = {
    baseline: ['REVIEWABLE', 0], overdraw: ['CONFLICT', 2], 'merge-mismatch': ['CONFLICT', 1],
    'recycle-gap': ['NEEDS_REVIEW', 1], 'rework-loop': ['CONFLICT', 5],
    'resource-clash': ['CONFLICT', 2], transfer: ['NEEDS_REVIEW', 22], combined: ['CONFLICT', 10]
  }
  assert.deepEqual(lineageScenarios, Object.keys(expected))
  for (const scenario of lineageScenarios) {
    const r = lineageDemo(scenario)
    assert.deepEqual([r.status, r.gaps.length], expected[scenario])
    assert.equal(r.authorized, false)
    assert.equal(r.synthetic, true)
    assert.ok(r.gaps.every(f => f.owner && f.action && f.reason))
    assert.deepEqual(JSON.parse(JSON.stringify(r)), r)
  }
})

test('trace records sources, both merge parents, consumers and separate residue', () => {
  const b = lineageFixture()
  const before = structuredClone(b)
  const r = reviewLineage(b)
  assert.deepEqual(before, b)
  assert.deepEqual(r, reviewLineage(before))
  const lot = id => r.trace.find(p => p.lot === id)
  assert.equal(lot(r.anchor).availableG, '1000')
  assert.deepEqual(lot('C').parents, ['A', 'EXT'])
  assert.deepEqual(lot('R').consumers, ['E5'])
  assert.deepEqual(lot('F').parents, ['C', 'R'])
  assert.equal(lot('F').availableG, '1050')
  assert.equal(lot('W').disposition, 'residue')
  assert.equal(lot('W').allocatedG, '0')
  b.events.reverse()
  assert.equal(reviewLineage(b).status, 'REVIEWABLE')
})

test('local equality is insufficient when two events consume the same inventory', () => {
  const r = lineageDemo('overdraw')
  assert.ok(r.findings.filter(f => f.id.startsWith('lineage.balance.')).every(f => f.status === 'PASS'))
  const f = get(r, 'allocation.A')
  assert.equal(f.reason, 'overdrawn_lot')
  assert.deepEqual(f.details, { availableG: '600', allocatedG: '1000' })
  assert.equal(get(r, 'allocation.B').reason, 'unaccounted_remainder')
})

test('preserve exact decimal grid including a billionth of a gram', () => {
  const b = lineageFixture()
  Object.assign(b.sources[1], { amount: '100000.000001', unit: 'mg' })
  const r = reviewLineage(b)
  assert.equal(get(r, 'allocation.EXT').details.availableG, '100.000000001')
  assert.equal(get(r, 'allocation.EXT').reason, 'unaccounted_remainder')
  b.sources[1].amount = '100000.0000001'
  assert.ok(reasons(b).includes('invalid_mass_or_unit'))
  b.sources[1].amount = 0
  assert.equal(reviewLineage(b).status, 'CONFLICT')
})

test('reject cycles, duplicate outputs and reuse of terminal material', () => {
  assert.ok(reasons(lineageFixture('rework-loop')).includes('dependency_cycle'))
  const b = lineageFixture()
  b.events[4].inputs[1].lot = 'W'
  assert.ok(reasons(b).includes('terminal_lot_reused'))
  b.events[4].outputs[0].lot = 'A'
  assert.ok(reasons(b).includes('duplicate_lot_or_event'))
})

test('inputs cannot silently override a batch basis or present an unlinked product', () => {
  const b = lineageFixture()
  b.events[4].inputs[1].basis = 'received'
  assert.ok(reasons(b).includes('different_basis'))
  const c = lineageFixture()
  const detached = structuredClone(c.sources[1])
  detached.lot = detached.review.lot = 'Z'
  detached.review.ref = 'independent'
  detached.disposition = 'product'
  detached.review.digest = subjectDigest(detached)
  c.sources.push(detached)
  assert.ok(reasons(c).includes('invalid_source_role'))
})

test('balancing two edited transfers cannot silently retain the old review', () => {
  const b = lineageFixture()
  const [recovery, final] = b.events.slice(3)
  recovery.outputs[0].amount = 300
  recovery.outputs[1].amount = 100
  final.inputs[1].amount = 300
  final.outputs[0].amount = 1
  assert.deepEqual(reasons(b), ['review_snapshot_changed', 'review_snapshot_changed'])
  assert.equal(reviewLineage(b).status, 'NEEDS_REVIEW')
  recovery.review.state = 'rejected'
  assert.equal(reviewLineage(b).status, 'CONFLICT')
})

test('P2 evidence is recomputed and a line change also reopens P3 records', () => {
  const b = lineageFixture()
  b.pilot.compliance.evidence[0].state = 'rejected'
  const r = reviewLineage(b)
  assert.equal(r.status, 'CONFLICT')
  assert.equal(r.gaps[0].id, 'pilot.compliance.operator')
  const transfer = lineageDemo('transfer')
  assert.equal(transfer.gaps.filter(g => g.id.startsWith('pilot.')).length, 14)
  assert.equal(transfer.gaps.filter(g => g.id.startsWith('lineage.')).length, 7)
  assert.equal(transfer.domains.schedule, 'NEEDS_REVIEW')
})

test('fail closed on unsupported envelopes and missing upstream data', () => {
  assert.throws(() => lineageDemo('invalid'), RangeError)
  const b = lineageFixture()
  for (const patch of [{ synthetic: false }, { policy: 'other' }, { contract: 'other' }, { events: null }]) {
    assert.throws(() => reviewLineage({ ...b, ...patch }), TypeError)
  }
  b.sources = []
  assert.equal(reviewLineage(b).status, 'NEEDS_REVIEW')
})

test('structured and human-readable reports expose the same stock conflict', () => {
  const path = fileURLToPath(new URL('../src/lineage-cli.mjs', import.meta.url))
  const run = (...args) => execFileSync(process.execPath, [path, ...args], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(run('combined', '--json')), lineageDemo('combined'))
  assert.match(run('overdraw'), /600 \| 1000/)
  assert.match(run('all'), /不授权/)
})
