// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { assessCompliance } from '../src/core/compliance.mjs'
import { complianceFixture } from '../src/providers/compliance.mjs'

function sample(scenario) {
  const target = {
    operator: 'Org', jurisdiction: 'Area', site: 'A', activity: 'pilot',
    process: 'v1', inventory: 'i1', envelope: 'c1', scale: 'group-1',
    configuration: 'a1', path: 'p1', outlet: 'd1', schedule: 'slot-1',
    start: '2026-12-16', end: '2026-12-19'
  }
  return { target, compliance: complianceFixture(target, scenario) }
}

const find = (sample, id) => assessCompliance(sample).find(row => row.id === id)
const issue = (row) => [row.id, row.status, row.reason]

test('compliance obligations remain fixed even without a supplied checklist', () => {
  const b = sample()
  const before = structuredClone(b)
  const results = assessCompliance(b)
  assert.equal(results.length, 5)
  assert.ok(results.every(r => r.status === 'PASS' && r.refs.length && r.owner && r.action))
  assert.deepEqual(b, before)
  assert.equal(find(b, 'offsiteWaste').applicability, 'NOT_APPLICABLE')
  b.compliance = {}
  const missing = assessCompliance(b)
  assert.equal(missing.length, 5)
  assert.ok(missing.every(r => r.status === 'UNKNOWN'))
})

test('explicit rejection, receipt, partial dates and pending applicability remain distinct', () => {
  const b = sample('compliance-gap')
  assert.deepEqual(assessCompliance(b).map(issue), [
    ['operator', 'UNKNOWN', 'applicability_unconfirmed'],
    ['installation', 'BLOCK', 'explicit_rejection'],
    ['risk', 'UNKNOWN', 'receipt_only'],
    ['discharge', 'CONDITIONAL', 'incomplete_window'],
    ['offsiteWaste', 'PASS', 'documented_exclusion']
  ])
})

test('a change of line and outlet reopens only the scoped items', () => {
  const b = sample()
  Object.assign(b.target, { configuration: 'a2', path: 'p2', outlet: 'd2' })
  assert.deepEqual(assessCompliance(b).filter(r => r.reason === 'scope_changed').map(r => r.id),
    ['installation', 'risk', 'discharge', 'offsiteWaste'])
  assert.equal(find(b, 'operator').status, 'PASS')
  b.target.jurisdiction = 'elsewhere'
  assert.ok(assessCompliance(b).every(r => r.status === 'UNKNOWN'))
})

test('extra scope restrictions and unverifiable evidence cannot count as coverage', () => {
  for (const patch of [
    { policy: 'old' }, { ref: ' ' }, { reviewer: 'other' }, { withdrawn: true },
    { withdrawn: undefined }, { from: '2026-02-30' }, { until: '2026-12-14' },
    { state: 'pending' }, { kind: 'application' }
  ]) {
    const b = sample()
    Object.assign(b.compliance.evidence[0], patch)
    assert.equal(find(b, 'operator').status, 'UNKNOWN')
  }
  const b = sample()
  b.compliance.evidence[0].scope.schedule = 'other'
  assert.equal(find(b, 'operator').reason, 'scope_changed')
  b.compliance.evidence.shift()
  assert.equal(find(b, 'operator').reason, 'missing_evidence')
})

test('exclusion needs a scoped, attributed, current basis on an eligible item', () => {
  for (const patch of [
    { basis: '' }, { reviewer: 'other' }, { withdrawn: true }, { policy: 'old' },
    { ref: '' }, { until: '2026-12-18' }, { state: 'pending' }
  ]) {
    const b = sample()
    Object.assign(b.compliance.applicability.at(-1), patch)
    assert.equal(find(b, 'offsiteWaste').status, 'UNKNOWN')
  }
  const b = sample()
  b.compliance.applicability[0].state = 'not_applicable'
  assert.equal(find(b, 'operator').status, 'UNKNOWN')
})

test('a scoped denial survives competing records even on the final date', () => {
  const b = sample()
  const competing = { ...b.compliance.evidence[0], ref: 'other', from: b.target.end }
  b.compliance.evidence.push(competing)
  assert.equal(find(b, 'operator').reason, 'ambiguous_evidence')
  competing.state = 'rejected'
  b.compliance.applicability[0].state = 'pending'
  assert.equal(find(b, 'operator').status, 'BLOCK')
  assert.equal(find(b, 'operator').applicability, 'UNKNOWN')
  competing.withdrawn = true
  assert.equal(find(b, 'operator').status, 'UNKNOWN')
})

test('out-of-scope activities, invalid dates and unknown obligations are rejected', () => {
  const b = sample()
  for (const patch of [{ activity: 'lab' }, { start: '2027-01-01' }, { end: '' }]) {
    assert.throws(() => assessCompliance({ ...b, target: { ...b.target, ...patch } }), TypeError)
  }
  b.compliance.evidence.push({ item: 'unsupported' })
  assert.throws(() => assessCompliance(b), TypeError)
})
