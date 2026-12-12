// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { assessSchedule } from '../src/core/schedule.mjs'

function fixture() {
  const target = { configuration: 'cfg-v2', path: 'path-A', schedule: 'schedule-1',
    start: '2026-12-16', end: '2026-12-19' }
  const port = lot => ({ lot })
  const event = (id, inputs, outputs) => ({ id, inputs: inputs.map(port), outputs: outputs.map(port) })
  const events = [event('split', ['external'], ['l', 'r']), event('left', ['l'], ['a']),
    event('right', ['r'], ['b']), event('merge', ['a', 'b'], ['end'])]
  const plan = {
    ref: 'plan/test', reviewer: 'demo', state: 'verified', scope: { ...target },
    slots: 6, capacity: 10, unit: 'slot',
    reservations: [{ ref: 'prior', start: 4, end: 5, load: 3 }],
    tasks: [
      { event: 'split', asset: 'A', start: 1, end: 1, load: 5 },
      { event: 'left', asset: 'B', start: 2, end: 4, load: 4 },
      { event: 'right', asset: 'C', start: 3, end: 5, load: 3 },
      { event: 'merge', asset: 'A', start: 6, end: 6, load: 6 }
    ]
  }
  return { target, events, plan }
}

const find = (b, id) => assessSchedule(b).find(x => x.id === id)

test('fork and join use the actual lot graph and simultaneous commitments', () => {
  const b = fixture()
  b.events.reverse()
  b.plan.tasks.reverse()
  const original = structuredClone(b)
  const result = assessSchedule(b)
  assert.deepEqual(result.map(f => f.id), ['plan', 'tasks', 'order', 'assets', 'shared'])
  assert.ok(result.every(f => f.status === 'PASS' && f.owner && f.action && f.refs.length))
  assert.deepEqual(find(b, 'shared').details, {
    slot: 4, peak: 10, capacity: 10, unit: 'slot', complete: true
  })
  assert.deepEqual(b, original)
})

test('a merge must follow all supplying lots, including the last closed endpoint', () => {
  const b = fixture()
  b.plan.tasks[3].start = 5
  const order = find(b, 'order')
  assert.equal(order.status, 'BLOCK')
  assert.equal(order.reason, 'precedence_conflict')
  assert.deepEqual(order.details, { lot: 'b', from: 'right', to: 'merge', end: 5, start: 5 })
  b.events[1].outputs[0].lot = 'b'
  assert.equal(find(b, 'order').status, 'UNKNOWN')
})

test('a single shared asset is unavailable at a common endpoint', () => {
  const b = fixture()
  Object.assign(b.plan.tasks[2], { asset: 'B', start: 4 })
  assert.equal(find(b, 'assets').reason, 'asset_overlap')
  b.plan.tasks[2].start = 5
  assert.equal(find(b, 'assets').status, 'PASS')
  assert.equal(find(b, 'shared').details.peak, 7)
  b.plan.tasks[2].asset = ''
  assert.equal(find(b, 'assets').status, 'UNKNOWN')
})

test('missing or duplicate events and tasks never become extra loads or full coverage', () => {
  for (const change of [
    b => b.events.push(b.events[1]), b => b.plan.tasks.push(b.plan.tasks[1]),
    b => b.plan.tasks.pop(), b => { b.plan.tasks[1].event = 'ghost' },
    b => { b.plan.tasks[1].start = 0 }, b => { b.plan.tasks[1].end = 7 },
    b => { b.plan.tasks[1].start = 2.5 }, b => { b.plan.tasks[1].start = 5 }
  ]) {
    const b = fixture()
    change(b)
    assert.equal(find(b, 'tasks').status, 'UNKNOWN')
    assert.equal(find(b, 'shared').status, 'UNKNOWN')
  }
})

test('ambiguous reservations, wrong units and absent demand require follow-up', () => {
  for (const change of [
    p => p.reservations.push({ ...p.reservations[0] }), p => { p.reservations = null },
    p => { p.reservations[0].load = 0 }, p => { p.reservations[0].unit = 'other' },
    p => { p.reservations[0].end = 3 }, p => { p.tasks[1].load = null },
    p => { p.unit = 'other' }, p => { p.capacity = -1 }
  ]) {
    const b = fixture()
    change(b.plan)
    assert.equal(find(b, 'shared').status, 'UNKNOWN')
  }
})

test('known conflicts survive missing tasks and invalid unrelated reservations', () => {
  const b = fixture()
  b.plan.tasks.shift()
  b.plan.tasks[1].asset = 'B'
  b.plan.tasks[2].start = 5
  b.plan.reservations.push({ ref: 'invalid', start: -1, end: 5, load: 10 })
  const results = assessSchedule(b)
  assert.equal(find(b, 'tasks').status, 'UNKNOWN')
  assert.deepEqual(results.filter(f => f.status === 'BLOCK').map(f => f.reason),
    ['precedence_conflict', 'asset_overlap', 'shared_overbooked'])
  assert.equal(find(b, 'shared').details.complete, false)
  assert.equal(find(b, 'shared').details.peak, 12)
})

test('only a traceable, current plan applies to this configuration and window', () => {
  for (const patch of [{ reviewer: ' ' }, { withdrawn: true }, { scope: null }, { slots: 0 },
    { state: 'submitted' }, { ref: '' }]) {
    const b = fixture()
    Object.assign(b.plan, patch)
    assert.deepEqual(assessSchedule(b).map(f => f.status), ['UNKNOWN'])
  }
  const b = fixture()
  b.plan.state = 'rejected'
  assert.equal(find(b, 'plan').status, 'BLOCK')
  b.target.path = 'new'
  assert.equal(find(b, 'plan').reason, 'scope_changed')
  assert.equal(find({}, 'plan').status, 'UNKNOWN')
})

test('large sparse horizons and sums crossing safe integers remain exact and serializable', () => {
  const b = fixture()
  b.plan.slots = Number.MAX_SAFE_INTEGER
  b.plan.capacity = Number.MAX_SAFE_INTEGER
  b.plan.reservations[0].load = Number.MAX_SAFE_INTEGER
  const shared = find(b, 'shared')
  assert.equal(shared.status, 'BLOCK')
  assert.equal(shared.details.peak, '9007199254740998')
  assert.deepEqual(JSON.parse(JSON.stringify(shared)), shared)
})
