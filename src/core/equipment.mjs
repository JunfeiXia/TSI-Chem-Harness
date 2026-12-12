// SPDX-License-Identifier: Apache-2.0
import { day, token } from './review.mjs'

const location = ['site', 'configuration', 'path']
const demandScope = ['process', 'scale', 'envelope', 'inventory']
const conditions = [...location, ...demandScope]
const period = (start, end) => day(start) && day(end) && start <= end
const positive = n => Number.isSafeInteger(n) && n > 0
const unknown = ['UNKNOWN', 'missing_evidence']
const stale = ['UNKNOWN', 'scope_changed']

// A single record represents a technical review for the joint conditions.
// Do not reconstruct a capability by combining unrelated marginal limits.
function evidence(record, target, keys, asset) {
  if (!token(record?.ref) || !token(record.reviewer) || !record.scope) return unknown
  if (record.withdrawn !== false) return ['UNKNOWN', 'withdrawal_unresolved']
  const scope = record.scope
  if (keys.some(k => !token(target[k]) || scope[k] !== target[k]) ||
      Object.entries(scope).some(([k, v]) => !token(v) || v !== target[k]) ||
      (asset !== undefined && record.asset !== asset)) return stale
  if (record.state === 'rejected') return ['BLOCK', 'explicit_conflict']
  if (record.state !== 'verified') return ['UNKNOWN', 'unverified_evidence']
}

function topology(route, target, steps, assignments) {
  const issue = evidence(route, target, [...conditions, 'activity', 'outlet'])
  if (issue) return issue
  const ids = route.assets
  if (!Array.isArray(ids) || !ids.length || !ids.every(token) ||
      assignments.length !== steps.length || new Set(ids).size !== ids.length) {
    return ['UNKNOWN', 'incomplete_path']
  }
  if (steps.some(step => assignments.filter(x => x?.step === step.id && token(x.asset)).length !== 1)) {
    return ['UNKNOWN', 'ambiguous_assignment']
  }
  if (steps.length !== ids.length ||
      steps.some((step, i) => assignments.find(x => x.step === step.id).asset !== ids[i])) {
    return ['BLOCK', 'path_mismatch']
  }
  return ['PASS', 'ordered_path_verified']
}

// Fictional working-volume ranges. Accept exact positive integers only.
function volume(interval) {
  const { unit, bounds } = interval ?? {}
  if (!['L', 'mL'].includes(unit) || !Array.isArray(bounds) || bounds.length !== 2) return
  const [lo, hi] = Array.from(bounds, x => unit === 'L' && positive(x) ? 1000 * x : x)
  if (positive(lo) && positive(hi) && lo <= hi) return [lo, hi]
}

function fit(row, target, step) {
  const { asset, capability, required } = row
  const issue = evidence(capability, target, conditions, asset)
  if (issue) return issue
  if (required?.step !== step.id) return stale
  const demandIssue = evidence(required, target, demandScope)
  if (demandIssue) return demandIssue
  if (!token(step.operation) || !token(row.operation) || !token(capability.operation)) return unknown
  if (row.operation !== step.operation || capability.operation !== step.operation) {
    return ['BLOCK', 'operation_mismatch']
  }
  const need = volume(required)
  const have = volume(capability)
  if (!need || !have) return ['UNKNOWN', 'invalid_volume_or_unit']
  const details = { asset, required: need, available: have, unit: 'mL' }
  if (need[1] < have[0] || need[0] > have[1]) return ['BLOCK', 'disjoint_volume', details]
  if (need[0] < have[0] || need[1] > have[1]) return ['CONDITIONAL', 'partial_volume', details]
  return ['PASS', 'volume_covered', details]
}

function inspection({ asset, inspection: record }, target) {
  const { from, until } = record ?? {}
  if (!period(from, until) || !period(target.start, target.end)) return ['UNKNOWN', 'invalid_window']
  if (from > target.end || until < target.start) return ['UNKNOWN', 'outside_window']
  const issue = evidence(record, target, location, asset)
  if (issue) return issue
  const details = { asset, from, until }
  if (from > target.start || until < target.end) return ['CONDITIONAL', 'incomplete_window', details]
  return ['PASS', 'inspection_covers_window', details]
}

function concurrent(pool, target) {
  const issue = evidence(pool, target, [...conditions, 'schedule', 'start', 'end'])
  if (issue) return issue
  const { start, end } = target
  const { capacity, demand, bookings, unit } = pool
  if (!period(start, end) || unit !== 'slot' || !positive(capacity) || !positive(demand) ||
      !Array.isArray(bookings) || pool.complete !== true ||
      new Set(bookings.map(b => b?.ref)).size !== bookings.length ||
      bookings.some(b => !token(b?.ref) || b.unit !== unit || !positive(b.load) ||
        !period(b.from, b.until))) return ['UNKNOWN', 'invalid_resource_plan']

  // Each booking is a constant load on an inclusive date interval. A new
  // maximum can only occur at the start of the window or of a booking.
  const starts = bookings.map(b => b.from).filter(d => start < d && d <= end)
  let peak = 0
  let date
  for (const d of [start, ...new Set(starts.sort())]) {
    const usage = bookings.reduce((n, b) => b.from <= d && d <= b.until ? n + b.load : n, demand)
    if (!Number.isSafeInteger(usage)) return ['UNKNOWN', 'invalid_resource_plan']
    if (usage > peak) { peak = usage; date = d }
  }
  const details = { date, peak, capacity, demand, unit }
  return peak > capacity ? ['BLOCK', 'shared_overbooked', details] : ['PASS', 'shared_covered', details]
}

export function assessEquipment({ target, steps, equipment }) {
  const findings = []
  function add(id, owner, action, references, [status, reason, details]) {
    const refs = references.filter(token)
    findings.push({ id, owner, status, reason, refs, action, ...(details && { details }) })
  }
  const { route, assignments, shared } = equipment ?? {}
  const rows = Array.isArray(assignments) ? assignments : []
  const valid = target && Array.isArray(steps) && steps.length && steps.every(s => token(s?.id)) &&
    new Set(steps.map(s => s.id)).size === steps.length
  add('line', '工程', '核对整线连接顺序、用途及排放去向', [route?.ref],
    valid ? topology(route, target, steps, rows) : ['UNKNOWN', 'invalid_route'])
  if (!valid) return findings
  for (const step of steps) {
    const matches = rows.filter(x => x?.step === step.id)
    const row = matches.length === 1 && token(matches[0].asset) ? matches[0] : null
    add('fit.' + step.id, '工艺工程', '复核同一工况下的工序适配和有效工作容积',
      [row?.required?.ref, row?.capability?.ref],
      row ? fit(row, target, step) : unknown)
    add('inspection.' + step.id, '设备', '核对实装设备的检验结论及全时段覆盖',
      [row?.inspection?.ref], row ? inspection(row, target) : unknown)
  }
  const refs = Array.isArray(shared?.bookings) ? shared.bookings.map(b => b?.ref) : []
  add('shared', '生产调度', '复核资源台账完整性及重叠时段承诺量', [shared?.ref, ...refs],
    concurrent(shared, target))
  return findings
}
