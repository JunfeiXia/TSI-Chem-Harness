// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { compareHandoff, contract, createHarness, fixture, review, scenarios } from '../src/index.mjs'

const row = (b, id) => b.records.find(r => r.item === id)
const finding = (b, id) => review(b).findings.find(f => f.id === id)
const changed = b => review(b).findings.filter(f => f.status !== 'PASS').map(f => f.id)

test('one policy for all demos, with no approval state', () => {
  const expected = { baseline: 'REVIEWABLE', transfer: 'NEEDS_REVIEW', conflict: 'CONFLICT', unknown: 'NEEDS_REVIEW' }
  assert.deepEqual(scenarios, Object.keys(expected))
  for (const scenario of scenarios) {
    const r = createHarness().demo(scenario)
    assert.equal(r.status, expected[scenario])
    assert.equal(r.authorized, false)
    assert.equal(r.synthetic, true)
    assert.equal(r.source.id, 'tsi.synthetic')
    assert.ok(r.findings.every(f => f.owner && f.reason))
  }
})

test('moving to another line invalidates the affected evidence only', () => {
  const b = fixture('transfer')
  assert.deepEqual(changed(b), ['discharge', 'fit', 'inspection', 'shared'])
  assert.equal(finding(b, 'fit').reason, 'scope_changed')
  assert.equal(finding(b, 'quality').status, 'PASS')
  assert.deepEqual(review(b).stages, { design: 'NEEDS_REVIEW', plan: 'NEEDS_REVIEW', results: 'REVIEWABLE' })
})

test('the same conditions must be referenced across multiple checks', () => {
  const b = fixture('baseline')
  b.request.envelope = 'conditions-v2'
  assert.deepEqual(changed(b), ['environment', 'discharge', 'fit', 'shared', 'handoff'])
  delete b.request.inventory
  assert.equal(finding(b, 'use').reason, 'scope_missing')
})

test('an explicit conflict persists alongside unknowns, partial dates or competing records', () => {
  const b = fixture('conflict')
  b.records.push({ ...row(b, 'use'), ref: 'alternative', state: 'verified' })
  row(b, 'handoff').from = '2026-12-17'
  assert.equal(finding(b, 'use').status, 'BLOCK')
  assert.equal(finding(b, 'handoff').reason, 'different_phase')
  assert.equal(finding(b, 'shared').status, 'UNKNOWN')
  assert.equal(review(b).status, 'CONFLICT')
})

test('no inference of validity from partial dates, predictions or absent applicability', () => {
  const b = fixture('unknown')
  assert.equal(finding(b, 'inspection').status, 'CONDITIONAL')
  assert.equal(finding(b, 'handoff').reason, 'evidence_not_established')
  assert.equal(finding(b, 'applicability').status, 'UNKNOWN')
  const record = row(b, 'inspection')
  record.until = '2026-12-15'
  assert.equal(finding(b, 'inspection').reason, 'outside_window')
  record.until = '2026-12-32'
  assert.equal(finding(b, 'inspection').reason, 'invalid_record_date')
  record.until = b.request.end
  record.from = b.request.start
  assert.equal(finding(b, 'inspection').status, 'PASS')
})

test('absent, untraceable and ambiguous evidence requires follow-up', () => {
  const b = fixture('baseline')
  row(b, 'quality').reviewer = ' '
  row(b, 'shared').policy = 'obsolete'
  b.records.push(structuredClone(row(b, 'use')))
  assert.deepEqual(changed(b), ['use', 'shared', 'quality'])
  assert.equal(finding(b, 'use').reason, 'ambiguous_records')
  b.records = []
  assert.equal(review(b).status, 'NEEDS_REVIEW')
  assert.equal(changed(b).length, 8)
})

test('reject malformed windows, policy drift, real dossiers and unknown activities', () => {
  for (const patch of [{ contract: 'other' }, { policy: 'old' }, { synthetic: false }, { records: [{ item: 'other' }] }]) {
    assert.throws(() => review({ ...fixture('baseline'), ...patch }), TypeError)
  }
  for (const patch of [{ activity: 'lab' }, { end: '2026-12-01' }, { start: '2026-02-29' }]) {
    const b = fixture('baseline')
    Object.assign(b.request, patch)
    assert.throws(() => review(b))
  }
})

test('the input remains unmodified, with a reproducible fingerprint for the same serialization', () => {
  const b = fixture('baseline')
  const before = structuredClone(b)
  const a = review(b)
  assert.deepEqual(b, before)
  assert.deepEqual(a, review(before))
  row(b, 'quality').ref = 'other'
  assert.notEqual(a.digest, review(b).digest)
})

test('mass conversion and closed intervals use exact decimal endpoints', () => {
  const { output, required } = row(fixture('baseline'), 'handoff')
  const compare = (bounds, unit = 'g') => compareHandoff({ ...output, bounds, unit }, required).status
  assert.equal(compare([90000, 110000], 'mg'), 'PASS')
  assert.equal(compare(['89.999999', '90']), 'CONDITIONAL')
  assert.equal(compare(['89', '89.999999']), 'BLOCK')
  assert.equal(compare(['90', '110.000001']), 'CONDITIONAL')
  for (const bounds of [[], [110, 90], [null, 100], [90.1, 100], ['0.0000001', 100], [-1, 100]]) {
    assert.equal(compare(bounds), 'UNKNOWN')
  }
  assert.equal(compare([95, 105], 'g/h'), 'UNKNOWN')
})

test('basis, phase, identity and reported quantity cannot be interchanged', () => {
  const { output, required } = row(fixture('baseline'), 'handoff')
  for (const field of ['basis', 'phase', 'material']) {
    const value = field === 'basis' ? 'dry' : 'other'
    assert.equal(compareHandoff({ ...output, [field]: value }, required).status, 'BLOCK')
    assert.equal(compareHandoff({ ...output, [field]: null }, required).status, 'UNKNOWN')
  }
  const p = { ...output, unit: '%', quantity: 'yield', basis: 'assay_molar', bounds: [85, 90] }
  assert.equal(compareHandoff({ ...p, quantity: 'area', basis: 'chromatographic_area' }, p).status, 'BLOCK')
  assert.equal(compareHandoff({ ...p, basis: 'isolated_molar' }, p).status, 'BLOCK')
  assert.equal(compareHandoff({ ...p, bounds: [99, 101] }, p).status, 'UNKNOWN')
  assert.equal(compareHandoff({ ...p, evidence: 'calculated' }, p).status, 'UNKNOWN')
})

test('additional scope restrictions cannot be dropped, including unknown dimensions', () => {
  const b = fixture('baseline')
  const s = row(b, 'use').scope
  s.configuration = 'other'
  assert.equal(finding(b, 'use').status, 'UNKNOWN')
  s.configuration = b.request.configuration
  assert.equal(finding(b, 'use').status, 'PASS')
  s.other = 'condition'
  assert.equal(finding(b, 'use').status, 'UNKNOWN')
})

test('a handoff must refer to this batch and method, with an explicit supported basis', () => {
  for (const field of ['batch', 'method']) {
    const b = fixture('baseline')
    const r = row(b, 'handoff')
    r.output[field] = r.required[field] = 'wrong'
    assert.equal(finding(b, 'handoff').status, 'BLOCK')
  }
  const { output, required } = row(fixture('baseline'), 'handoff')
  for (const basis of ['unknown', 'received']) {
    const port = { ...output, quantity: 'yield', basis, unit: '%', bounds: [80, 90] }
    assert.equal(compareHandoff(port, port).status, 'UNKNOWN')
  }
  assert.equal(compareHandoff({ ...output, pressure: 'unknown' }, required).status, 'UNKNOWN')
})

test('provider selection is explicit and has no fallback', () => {
  const provider = { id: 'test', version: '1', contract, load: fixture }
  assert.throws(() => createHarness({ provider: { ...provider, contract: 'bad' } }), TypeError)
  const app = createHarness({ provider })
  assert.equal(app.read('baseline').source.id, provider.id)
  assert.throws(() => app.read(''), TypeError)
  assert.throws(() => app.read('missing'), RangeError)
  assert.throws(() => app.demo(), RangeError)
})
