// SPDX-License-Identifier: Apache-2.0
import { day, token } from './review.mjs'

const positive = n => Number.isSafeInteger(n) && n > 0
const rows = value => Array.isArray(value) ? value : []
const timed = (row, slots) => positive(row.start) && positive(row.end) &&
  row.start <= row.end && row.end <= slots

// Exclude ambiguous keys from the known subset instead of picking a row or
// adding the same commitment twice.
function unique(items, field) {
  const index = new Map()
  for (const item of items) {
    const key = item?.[field]
    if (token(key)) index.set(key, index.has(key) ? null : item)
  }
  return new Map([...index].filter(([, item]) => item))
}

function scopeMatches(target, scope) {
  return day(target?.start) && day(target.end) && target.start <= target.end &&
    ['configuration', 'path', 'schedule', 'start', 'end'].every(k =>
      token(target[k]) && scope?.[k] === target[k]) &&
    Object.entries(scope).every(([k, v]) => token(v) && target[k] === v)
}

function precedence(events, tasks, complete) {
  const producers = new Map()
  for (const event of events.values()) {
    if (!Array.isArray(event.outputs) || !Array.isArray(event.inputs)) complete = false
    for (const output of rows(event.outputs)) {
      if (!token(output?.lot) || producers.has(output.lot)) {
        complete = false
        if (output) producers.set(output.lot, null)
      } else producers.set(output.lot, event.id)
    }
  }
  for (const event of events.values()) {
    const consumer = tasks.get(event.id)
    for (const input of rows(event.inputs)) {
      if (!token(input?.lot)) { complete = false; continue }
      // External lots have no upstream task. The ledger checks their origin.
      const producer = tasks.get(producers.get(input.lot))
      if (producer && consumer && producer.end >= consumer.start) {
        return ['BLOCK', 'precedence_conflict', { lot: input.lot, from: producer.event,
          to: consumer.event, end: producer.end, start: consumer.start }]
      }
    }
  }
  return complete ? ['PASS', 'precedence_covered'] : ['UNKNOWN', 'incomplete_precedence']
}

function assets(tasks, complete) {
  const last = new Map()
  for (const task of [...tasks.values()].sort((a, b) => a.start - b.start)) {
    if (!token(task.asset)) { complete = false; continue }
    const previous = last.get(task.asset)
    if (previous && previous.end >= task.start) {
      return ['BLOCK', 'asset_overlap', { asset: task.asset, slot: task.start,
        events: [previous.event, task.event] }]
    }
    last.set(task.asset, task)
  }
  return complete ? ['PASS', 'assets_available'] : ['UNKNOWN', 'incomplete_assets']
}

function shared(plan, tasks, complete) {
  const { capacity, unit, slots, reservations } = plan
  if (!positive(capacity) || unit !== 'slot') return ['UNKNOWN', 'invalid_resource_pool']
  const booked = unique(rows(reservations), 'ref')
  if (!Array.isArray(reservations) || booked.size !== reservations.length) complete = false
  // Closed slots. Aggregate changes only at boundaries, even on sparse horizons.
  const changes = new Map()
  const add = (at, n) => changes.set(at, (changes.get(at) ?? 0n) + n)
  for (const item of [...tasks.values(), ...booked.values()]) {
    if (!timed(item, slots) || !positive(item.load) ||
        (Object.hasOwn(item, 'unit') && item.unit !== unit)) {
      complete = false
      continue
    }
    add(item.start, BigInt(item.load))
    if (item.end < slots) add(item.end + 1, -BigInt(item.load))
  }
  let current = 0n, peak = 0n, slot = null
  for (const at of [...changes.keys()].sort((a, b) => a - b)) {
    current += changes.get(at)
    if (current > peak) { peak = current; slot = at }
  }
  const details = { slot, peak: peak > Number.MAX_SAFE_INTEGER ? String(peak) : Number(peak),
    capacity, unit, complete }
  // A known subset can prove overbooking but cannot prove availability.
  if (peak > capacity) return ['BLOCK', 'shared_overbooked', details]
  if (!complete) return ['UNKNOWN', 'incomplete_resource_plan', details]
  return ['PASS', 'shared_covered', details]
}

export function assessSchedule({ target, events, plan } = {}) {
  const findings = []
  function add(id, owner, action, [status, reason, details], extra = []) {
    const refs = [...new Set([plan?.ref, ...extra].filter(token))]
    findings.push({ id, status, reason, owner, action, refs, ...(details && { details }) })
  }
  const review = result => {
    add('plan', '生产调度', '核对排程版本、实装范围、计划日期和复核记录', result)
    return findings
  }
  if (!token(plan?.ref) || !token(plan.reviewer) || plan.withdrawn === true) {
    return review(['UNKNOWN', 'unverified_plan'])
  }
  if (!scopeMatches(target, plan.scope)) return review(['UNKNOWN', 'scope_changed'])
  if (plan.state === 'rejected') return review(['BLOCK', 'plan_rejected'])
  if (plan.state !== 'verified' || !positive(plan.slots)) return review(['UNKNOWN', 'invalid_plan'])
  review(['PASS', 'plan_verified'])

  checkSlots(events, plan, add)
  return findings
}

// The project archive verifies the plan's own scope and provenance before
// invoking the same slot checks, without manufacturing a demo reviewer.
export function checkSlots(events, plan, add) {
  const operations = unique(rows(events), 'id')
  const tasks = unique(rows(plan.tasks), 'event')
  for (const [id, task] of tasks) {
    if (!operations.has(id) || !timed(task, plan.slots)) tasks.delete(id)
  }
  const complete = tasks.size > 0 && tasks.size === rows(events).length &&
    tasks.size === rows(plan.tasks).length
  add('tasks', '生产调度', '确认每个事件只有一项对应任务且时隙在计划内',
    complete ? ['PASS', 'tasks_matched'] : ['UNKNOWN', 'incomplete_assignments'])
  add('order', '工艺工程', '核对上游完成与下游接收同批物料的时序', precedence(operations, tasks, complete))
  add('assets', '设备', '复核同一设备的工序占用时隙', assets(tasks, complete))
  add('shared', '生产调度', '复核各工序申请与已有预约的同时占用峰值',
    shared(plan, tasks, complete), rows(plan.reservations).map(r => r?.ref))
}
