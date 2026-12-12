// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { assessEquipment } from '../src/core/equipment.mjs'
import { equipmentFixture } from '../src/providers/equipment.mjs'

function sample(scenario = 'baseline') {
  const target = {
    site: 'A', activity: 'pilot', process: 'R1', scale: 'scale-v1', inventory: 'inv-v1',
    configuration: 'v2', path: 'P', envelope: 'E1', outlet: 'O1',
    schedule: 'slot-A', start: '2026-12-16', end: '2026-12-19'
  }
  const steps = ['reaction', 'isolation', 'finishing'].map((operation, index) =>
    ({ id: 'S' + (index + 1), operation }))
  return { target, steps, equipment: equipmentFixture(target, steps, scenario) }
}

const find = (data, id) => assessEquipment(data).find(f => f.id === id)

test('each of three steps needs an assigned asset, a joint range and a current inspection', () => {
  const data = sample()
  const results = assessEquipment(data)
  assert.equal(results.length, 8)
  assert.equal(new Set(results.map(f => f.id)).size, results.length)
  assert.ok(results.every(f => f.status === 'PASS' && f.refs.length && f.owner && f.action))
  assert.deepEqual(find(data, 'fit.S1').details.available, [1000, 5000])
  data.equipment.route.assets.reverse()
  assert.equal(find(data, 'line').status, 'BLOCK')
  data.equipment.assignments.pop()
  assert.equal(find(data, 'line').status, 'UNKNOWN')
  assert.equal(find(data, 'inspection.S3').status, 'UNKNOWN')
})

test('partial range, inspection gap and overlapping shared load all remain visible', () => {
  const data = sample('equipment-gap')
  assert.equal(find(data, 'fit.S2').status, 'CONDITIONAL')
  assert.equal(find(data, 'inspection.S3').status, 'CONDITIONAL')
  assert.equal(find(data, 'shared').status, 'BLOCK')
  assert.equal(find(data, 'shared').details.peak, 11)
  assert.equal(find(data, 'shared').details.date, data.target.start)
})

test('capability needs comparable units, ordered endpoints and matching conditions', () => {
  const data = sample()
  const cap = data.equipment.assignments[0].capability
  cap.bounds = [2, 4]
  assert.equal(find(data, 'fit.S1').status, 'PASS')
  cap.bounds = [4, 5]
  assert.equal(find(data, 'fit.S1').status, 'CONDITIONAL')
  cap.bounds = [5, 7]
  assert.equal(find(data, 'fit.S1').status, 'BLOCK')
  for (const interval of [[7, 5], [1], [0, 5], [null, 5], [2.5, 5], [1, 1e20]]) {
    cap.bounds = interval
    assert.equal(find(data, 'fit.S1').status, 'UNKNOWN')
  }
  cap.bounds = [1, 5]
  cap.unit = 'kg'
  assert.equal(find(data, 'fit.S1').status, 'UNKNOWN')
  cap.unit = 'L'
  cap.operation = 'other'
  assert.equal(find(data, 'fit.S1').reason, 'operation_mismatch')
  cap.scope.envelope = 'different'
  assert.equal(find(data, 'fit.S1').reason, 'scope_changed')
})

test('changes reopen affected items without transferring old equipment evidence', () => {
  for (const key of ['site', 'path', 'configuration']) {
    const data = sample()
    data.target[key] = 'new'
    assert.ok(assessEquipment(data).every(f => f.status === 'UNKNOWN'))
  }
  const data = sample()
  data.target.scale = 'new'
  assert.equal(find(data, 'fit.S1').status, 'UNKNOWN')
  assert.equal(find(data, 'inspection.S1').status, 'PASS')
  data.equipment.assignments[0].inspection.asset = 'another-asset'
  assert.equal(find(data, 'inspection.S1').status, 'UNKNOWN')
  const mixed = sample()
  const [a, b] = mixed.equipment.assignments
  a.required = b.required
  assert.equal(find(mixed, 'fit.S1').reason, 'scope_changed')
  b.required.scope.process = 'old'
  assert.equal(find(mixed, 'fit.S2').reason, 'scope_changed')
})

test('receipts and stale dates do not establish inspection coverage', () => {
  const data = sample()
  const doc = data.equipment.assignments[0].inspection
  doc.state = 'submitted'
  assert.equal(find(data, 'inspection.S1').status, 'UNKNOWN')
  doc.state = 'rejected'
  assert.equal(find(data, 'inspection.S1').status, 'BLOCK')
  doc.from = '2026-12-01'
  doc.until = '2026-12-15'
  assert.equal(find(data, 'inspection.S1').reason, 'outside_window')
  doc.until = '2026-12-32'
  assert.equal(find(data, 'inspection.S1').reason, 'invalid_window')
})

test('shared usage is the peak within the requested window with inclusive endpoints', () => {
  const data = sample()
  const pool = data.equipment.shared
  pool.bookings[0].until = '2026-12-18'
  pool.bookings[1].from = '2026-12-18'
  pool.bookings.push({ ref: 'outside', unit: 'slot', load: 100,
    from: '2026-12-20', until: '2026-12-21' })
  assert.equal(find(data, 'shared').details.peak, pool.capacity)
  assert.equal(find(data, 'shared').status, 'PASS')
  pool.capacity--
  assert.equal(find(data, 'shared').details.date, '2026-12-18')
  assert.equal(find(data, 'shared').status, 'BLOCK')
  pool.bookings.reverse()
  assert.equal(find(data, 'shared').details.peak, 10)
})

test('an incomplete or ambiguous capacity plan cannot imply zero concurrent usage', () => {
  for (const change of [{ bookings: null }, { complete: false }, { capacity: -1 }, { unit: 'daily' }]) {
    const data = sample()
    Object.assign(data.equipment.shared, change)
    assert.equal(find(data, 'shared').status, 'UNKNOWN')
  }
  const data = sample()
  data.equipment.shared.bookings.push(data.equipment.shared.bookings[0])
  assert.equal(find(data, 'shared').status, 'UNKNOWN')
  data.equipment = null
  assert.ok(assessEquipment(data).every(f => f.status === 'UNKNOWN'))
})
