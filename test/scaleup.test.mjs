// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { scaleupFixture, scaleupDemo, scaleupScenarios, reviewScaleup } from '../src/index.mjs'

const find = (b, id) => reviewScaleup(b).findings.find(f => f.id === 'handoff.' + id)
const expected = {
  baseline: ['REVIEWABLE', 0], 'handoff-gap': ['CONFLICT', 3],
  'equipment-gap': ['CONFLICT', 3], 'compliance-gap': ['CONFLICT', 4],
  transfer: ['NEEDS_REVIEW', 14], combined: ['CONFLICT', 10]
}

test('six independent scenarios, no activity permissions, every gap has an owner and next action', () => {
  assert.deepEqual(scaleupScenarios, Object.keys(expected))
  for (const [scenario, [status, count]] of Object.entries(expected)) {
    const r = scaleupDemo(scenario)
    assert.deepEqual([r.status, r.gaps.length], [status, count])
    assert.equal(r.authorized, false)
    assert.equal(r.synthetic, true)
    assert.equal(new Set(r.findings.map(f => f.id)).size, r.findings.length)
    assert.ok(r.gaps.every(g => g.owner && g.action && g.status !== 'PASS'))
    assert.deepEqual(JSON.parse(JSON.stringify(r)), r)
    if (scenario.endsWith('-gap')) {
      for (const [domain, state] of Object.entries(r.domains)) {
        assert.equal(state, scenario.startsWith(domain) ? 'CONFLICT' : 'REVIEWABLE')
      }
    }
  }
})

test('two actual lab transfers and two independent pilot projections are traceable', () => {
  const b = scaleupFixture()
  const original = structuredClone(b)
  const r = reviewScaleup(b)
  assert.equal(r.findings.length, 31)
  assert.ok(r.findings.every(f => f.refs.length && f.status === 'PASS'))
  assert.ok(r.route.every(x => x.pilotComparison === 'CHECKED' && x.chain === 'REVIEWABLE'))
  assert.deepEqual(r.route.map(x => x.plannedLot), ['P-01', 'P-02'])
  assert.equal(find(b, 'lab.S1-S2.mass').details.output.evidence, 'measured')
  assert.equal(find(b, 'pilot.S1-S2.mass').details.output.evidence, 'calculated')
  assert.deepEqual(b, original)
  assert.deepEqual(reviewScaleup(original), r)
  r.target.path = 'edited'
  assert.deepEqual(b, original)
})

test('a line change keeps historic lab data while retiring pilot comparisons', () => {
  const before = scaleupDemo('baseline')
  const after = scaleupDemo('transfer')
  assert.notEqual(after.digest, before.digest)
  assert.deepEqual(after.lab, before.lab)
  const lab = r => r.findings.filter(f => f.id.startsWith('handoff.lab.'))
  assert.deepEqual(lab(before), lab(after))
  assert.ok(after.route.every(x => x.pilotComparison === 'DEFERRED'))
  assert.ok(after.gaps.every(g => g.reason === 'scope_changed'))
  assert.equal(after.findings.find(f => f.id === 'compliance.operator').status, 'PASS')
  assert.deepEqual(after.domains, { handoff: 'NEEDS_REVIEW', equipment: 'NEEDS_REVIEW', compliance: 'NEEDS_REVIEW' })
})

test('a late link cannot clear a prior conflict, and no single domain hides other gaps', () => {
  const r = scaleupDemo('combined')
  assert.equal(r.route[1].chain, 'CONFLICT')
  assert.equal(r.route[1].local, 'NEEDS_REVIEW')
  assert.ok(Object.values(r.domains).every(x => x === 'CONFLICT'))
  assert.deepEqual(r.gaps.filter(g => g.status === 'BLOCK').map(g => g.reason),
    ['different_method', 'shared_overbooked', 'explicit_rejection'])
  for (const code of ['missing_assessment', 'partial_volume', 'receipt_only', 'incomplete_window']) {
    assert.ok(r.gaps.some(g => g.reason === code))
  }
})

test('mixed lots, samples, methods and evidence types cannot support both measures', () => {
  for (const [field, value, reason] of [
    ['batch', 'L-02', 'different_batch'], ['material', 'other', 'different_material'],
    ['method', 'AREA-v4', 'different_method'], ['evidence', 'calculated', 'evidence_not_established'],
    ['basis', 'unknown', 'missing_basis'], ['quantity', 'yield', 'different_quantity']
  ]) {
    const b = scaleupFixture()
    b.lab.runs[0].output.area[field] = value
    assert.equal(find(b, 'lab.S1-S2.area').reason, reason)
    assert.equal(find(b, 'bridge.S1-S2').reason, 'lab_snapshot_changed')
    assert.notEqual(reviewScaleup(b).status, 'REVIEWABLE')
  }
  for (const key of ['lot', 'ref', 'sample']) {
    const b = scaleupFixture()
    b.lab.runs[1][key] = b.lab.runs[0][key]
    assert.equal(find(b, 'lineage').status, 'BLOCK')
  }
})

test('two aligned pilot fields still need their assessed version, and mass cannot be zero', () => {
  const b = scaleupFixture()
  const out = b.bridges[0].projected.mass
  const need = b.steps[1].accept.mass
  out.bounds = [500, 550]
  need.bounds = [490000, 560000]
  assert.equal(find(b, 'bridge.S1-S2').reason, 'pilot_snapshot_changed')
  assert.equal(reviewScaleup(b).status, 'NEEDS_REVIEW')
  need.bounds = [0, 1100]
  out.bounds = [0, 0]
  assert.equal(find(b, 'pilot.S1-S2.mass').reason, 'no_transferable_mass')
  out.bounds = [0, 1]
  assert.equal(find(b, 'pilot.S1-S2.mass').status, 'CONDITIONAL')
})

test('a partial date window does not conceal a conflicting range', () => {
  const b = scaleupFixture()
  b.bridges[0].until = b.target.start
  assert.equal(find(b, 'bridge.S1-S2').status, 'CONDITIONAL')
  b.steps[1].accept.mass.bounds = [1, 2]
  assert.equal(find(b, 'pilot.S1-S2.mass').reason, 'disjoint')
  assert.equal(reviewScaleup(b).status, 'CONFLICT')
  b.bridges[0].until = '2026-12-15'
  assert.equal(find(b, 'bridge.S1-S2').reason, 'outside_window')
  assert.equal(reviewScaleup(b).route[0].pilotComparison, 'DEFERRED')
})

test('a duplicate, absent or rejected record never silently selects a favorable source', () => {
  const b = scaleupFixture()
  const alt = structuredClone(b.bridges[0])
  b.bridges.push(alt)
  assert.equal(find(b, 'bridge.S1-S2').reason, 'ambiguous_assessment')
  alt.state = 'rejected'
  assert.equal(find(b, 'bridge.S1-S2').status, 'BLOCK')
  b.bridges = []
  b.lab.runs = []
  delete b.equipment
  delete b.compliance
  const missing = reviewScaleup(b)
  assert.ok(Object.values(missing.domains).every(s => s === 'NEEDS_REVIEW'))
  assert.equal(missing.status, 'NEEDS_REVIEW')
})

test('withdrawal and revision changes invalidate the relevant supporting evidence', () => {
  for (const edit of [
    b => { b.lab.runs[0].withdrawn = true },
    b => { b.equipment.assignments[2].inspection.withdrawn = true },
    b => { b.bridges[0].withdrawn = true },
    b => { b.compliance.evidence[0].withdrawn = true },
    b => { b.lab.revision = 'new' },
    b => { b.target.scale = 'new' }
  ]) {
    const b = scaleupFixture()
    edit(b)
    assert.equal(reviewScaleup(b).status, 'NEEDS_REVIEW')
  }
})

test('the closed route rejects foreign contracts, unsupported edges and invalid timelines', () => {
  for (const edit of [
    b => { b.synthetic = false }, b => { b.contract = 'tsi.review/1' },
    b => { b.policy = 'other' }, b => { b.steps.reverse() },
    b => { b.bridges[0].to = 'S3' }, b => { b.target.end = '2026-12-01' },
    b => { b.target.activity = 'lab' }, b => { b.lab.runs[0].step = 'unknown' }
  ]) {
    const b = scaleupFixture()
    edit(b)
    assert.throws(() => reviewScaleup(b))
  }
  assert.throws(() => scaleupDemo('unknown'), RangeError)
})

test('CLI exports the same structured report and a readable gap list', () => {
  const cli = fileURLToPath(new URL('../src/scaleup-cli.mjs', import.meta.url))
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(run('combined', '--json')), scaleupDemo('combined'))
  const text = run('combined')
  for (const term of ['S1 → S2', 'S2 → S3', '工艺工程', '受理回执', '11 / 10', '不授权']) {
    assert.ok(text.includes(term), term)
  }
  assert.match(run('transfer'), /暂缓比较/)
})
