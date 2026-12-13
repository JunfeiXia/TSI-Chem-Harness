// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyFacts } from '../src/core/verification.mjs'
import { verificationFixture } from '../src/providers/verification.mjs'

function run(alter) {
  const facts = verificationFixture()
  alter(facts)
  return verifyFacts(facts)
}
const find = (report, id) => report.findings.find(row => row.id === id)

test('anonymous facts have distinct traceable checks and no implicit authorization', () => {
  const facts = verificationFixture()
  const copy = structuredClone(facts)
  const result = verifyFacts(facts)
  assert.deepEqual(facts, copy)
  assert.deepEqual(result, verifyFacts(JSON.parse(JSON.stringify(facts))))
  assert.equal(result.contract, 'tsi.verification/1')
  assert.equal(result.authorized, false)
  assert.equal(result.status, 'REVIEWABLE')
  assert.equal(new Set(result.findings.map(f => f.id)).size, result.findings.length)
  assert.deepEqual(Object.keys(result.domains).sort(), ['balance', 'compliance', 'equipment', 'impurity', 'supply'])
  const refs = new Set()
  JSON.stringify(facts, (k, v) => { if (k === 'ref') refs.add(v); return v })
  for (const row of result.findings) {
    assert.equal(row.status, 'PASS')
    assert.ok(row.refs.length && row.refs.every(x => refs.has(x)))
    assert.equal(result.domains[row.domain], 'REVIEWABLE')
  }
})

test('exact mass, incomplete accounting, zero mass and invalid units remain distinct', () => {
  const converted = run(f => {
    Object.assign(f.steps[1].inputs[0], { amount: '0.095', unit: 'kg' })
    Object.assign(f.steps[1].output, { amount: 90000, unit: 'mg' })
  })
  assert.equal(converted.status, 'REVIEWABLE')
  for (const [change, reason, expected] of [
    [f => { f.steps[1].output.amount = '90.000001' }, 'unbalanced_step', 'BLOCK'],
    [f => { f.steps[1].output.amount = 0 }, 'zero_mass', 'BLOCK'],
    [f => { f.steps[1].output.unit = '%' }, 'invalid_mass_or_unit', 'UNKNOWN'],
    [f => { f.steps[1].residue = null }, 'invalid_mass_or_unit', 'UNKNOWN']
  ]) {
    const row = find(run(change), 'balance.step.T2')
    assert.equal(row.reason, reason)
    assert.equal(row.status, expected)
  }
  const unused = run(f => { f.source.amount = 101 })
  assert.equal(find(unused, 'balance.allocation.B1').reason, 'unaccounted_remainder')
  assert.equal(unused.status, 'NEEDS_REVIEW')
})

test('individually balanced steps can overdraw stock across different recipients', () => {
  const reuse = f => {
    f.steps[1].inputs.push({ ...f.steps[0].inputs[0], amount: 1 })
    f.steps[1].output.amount++
  }
  const conflict = run(reuse)
  for (const id of ['T1', 'T2']) assert.equal(find(conflict, 'balance.step.' + id).status, 'PASS')
  const overdraw = find(conflict, 'balance.allocation.B1')
  assert.equal(overdraw.status, 'BLOCK')
  assert.equal(overdraw.reason, 'overdrawn_lot')
  assert.deepEqual(overdraw.refs, ['F1', 'X1', 'R1', 'R2'])
  const unknown = run(f => { reuse(f); f.steps[1].state = 'pending' })
  assert.equal(unknown.status, 'NEEDS_REVIEW')
  assert.equal(find(unknown, 'balance.allocation.B1').status, 'UNKNOWN')
  const mixed = run(f => { reuse(f); f.steps[1].inputs.push({ lot: 'B1' }) })
  assert.equal(find(mixed, 'balance.allocation.B1').status, 'BLOCK')
  const split = run(f => { reuse(f); f.source.amount++ })
  assert.equal(split.status, 'REVIEWABLE')
})

test('lot origins are unique and earlier than their consumers', () => {
  const unknown = run(f => { f.steps[1].inputs[0].lot = 'B9' })
  assert.equal(unknown.status, 'NEEDS_REVIEW')
  assert.equal(find(unknown, 'balance.input.T2.1').reason, 'missing_origin')
  const cycle = run(f => { f.steps[0].inputs[0].lot = 'B3' })
  assert.equal(find(cycle, 'balance.input.T1.1').reason, 'invalid_lot_order')
  assert.equal(cycle.status, 'CONFLICT')
  assert.throws(() => run(f => { f.steps[0].output.lot = 'B1' }), TypeError)
})

test('each receiving position uses the measured batch and compatible impurity definition', () => {
  for (const [change, status, reason] of [
    [{ bounds: [0, 3] }, 'PASS', 'contained'],
    [{ bounds: [3, 5] }, 'CONDITIONAL', 'partial_coverage'],
    [{ bounds: ['3.000001', 5] }, 'BLOCK', 'disjoint'],
    [{ method: 'M2' }, 'BLOCK', 'different_method'],
    [{ analyte: 'I2' }, 'BLOCK', 'different_material'],
    [{ unit: 'g' }, 'UNKNOWN', 'invalid_interval_or_unit'],
    [{ bounds: [0, 101] }, 'UNKNOWN', 'invalid_interval_or_unit']
  ]) {
    const result = run(f => Object.assign(f.steps[0].output.assay, change))
    const row = find(result, 'impurity.T2.1')
    assert.equal(row.status, status)
    assert.equal(row.reason, reason)
    assert.deepEqual(row.refs, ['F1', 'R2', 'R1'])
    assert.equal(find(result, 'impurity.T1.1').status, 'PASS')
  }
  const pending = run(f => { f.steps[0].withdrawn = true; f.steps[0].output.assay.bounds = [4, 5] })
  assert.equal(pending.status, 'NEEDS_REVIEW')
  assert.equal(find(pending, 'impurity.T2.1').status, 'UNKNOWN')
})

test('joint capability, actual asset and inspection periods are checked separately', () => {
  for (const [bounds, expected] of [
    [[2000, 4000], 'PASS'], [[3000, 6000], 'CONDITIONAL'], [[4100, 6000], 'BLOCK'], [[0, 5000], 'UNKNOWN']
  ]) {
    const result = run(f => Object.assign(f.steps[0].capability, { bounds, unit: 'mL' }))
    assert.equal(find(result, 'equipment.fit.T1').status, expected)
    assert.equal(find(result, 'equipment.inspection.T1').status, 'PASS')
  }
  for (const [changes, expected] of [
    [{ until: '2026-03-05' }, 'PASS'], [{ until: '2026-03-01' }, 'CONDITIONAL'],
    [{ until: '2026-02-28' }, 'UNKNOWN'], [{ state: 'rejected' }, 'BLOCK'],
    [{ state: 'rejected', asset: 'A2' }, 'UNKNOWN'], [{ withdrawn: true }, 'UNKNOWN']
  ]) {
    const result = run(f => Object.assign(f.steps[0].inspection, changes))
    assert.equal(find(result, 'equipment.inspection.T1').status, expected)
    assert.equal(find(result, 'equipment.fit.T1').status, 'PASS')
  }
  const stale = run(f => { f.scope.line = 'L2'; f.steps[1].capability.bounds = [7, 10] })
  assert.equal(stale.status, 'NEEDS_REVIEW')
  assert.equal(stale.domains.compliance, 'NEEDS_REVIEW')
  assert.equal(stale.domains.supply, 'REVIEWABLE')
})

test('current veto cannot be hidden and stale or unverified denials have no veto power', () => {
  const deny = { state: 'rejected', ref: 'Z1' }
  for (const channel of ['supply', 'compliance']) {
    const result = run(f => f[channel].push({ ...f[channel][0], ...deny }))
    assert.equal(result.domains[channel], 'CONFLICT')
    for (const extra of [{ spec: 'Q2' }, { until: '2026-02-01' }, { reviewer: null }, { withdrawn: true }]) {
      const old = run(f => Object.assign(f[channel][0], deny, extra))
      assert.equal(old.domains[channel], 'NEEDS_REVIEW')
    }
    assert.equal(run(f => { f[channel] = [] }).domains[channel], 'NEEDS_REVIEW')
  }
  const changed = run(f => { f.scope.supplier = 'V2'; f.source.assay.bounds = [6, 7] })
  assert.equal(changed.status, 'NEEDS_REVIEW')
  assert.equal(changed.domains.supply, 'NEEDS_REVIEW')
  assert.equal(changed.domains.compliance, 'NEEDS_REVIEW')
  assert.equal(find(changed, 'equipment.inspection.T2').status, 'PASS')
})

test('missing evidence cannot default to coverage and independent conflicts remain visible', () => {
  for (const change of [
    f => { delete f.source }, f => { delete f.steps[1].inspection }, f => { f.steps[1].capability = null },
    f => { delete f.steps[0].output.assay }, f => { delete f.steps[1].inputs[0].accept },
    f => { delete f.steps[1].reviewer }, f => { delete f.supply }, f => { delete f.compliance }
  ]) assert.equal(run(change).status, 'NEEDS_REVIEW')
  const result = run(f => { f.compliance = []; f.steps[0].output.assay.bounds = [4, 7] })
  assert.equal(result.status, 'CONFLICT')
  assert.equal(result.domains.compliance, 'NEEDS_REVIEW')
  assert.equal(result.domains.impurity, 'CONFLICT')
})

test('closed schema rejects labels, text, paths, duplicate refs and active data without echoing values', () => {
  let touched = false
  const accessor = { enumerable: true, get() { touched = true; return 'Z1' } }
  for (const change of [
    f => { f.steps[1].output.assay.expected = 'PASS' }, f => { f.source.lot = '../private' },
    f => { f.scope.process = 'free form text' }, f => { f.source.state = 'approved' },
    f => { f.source.amount = '1.0000001' }, f => { f.source.amount = 0.1 },
    f => { f.steps[0].inspection.ref = 'J1' }, f => { f.steps[1].id = 'T1' },
    f => { f.scope.start = '2026-03-06' }, f => { f.scope.end = '2026-02-30' },
    f => { f.steps[0].inputs.length = 1000 }, f => { delete f.steps[0] },
    f => { f.steps[Symbol()] = 1 }, f => { f.steps[0].inputs[0][Symbol()] = true },
    f => Object.setPrototypeOf(f.source, { active: true }),
    f => Object.defineProperty(f.source, 'lot', accessor), f => Object.defineProperty(f.steps, 0, accessor)
  ]) assert.throws(() => run(change), err => err instanceof TypeError && !err.message.includes('private'))
  assert.equal(touched, false)
})
