// SPDX-License-Identifier: Apache-2.0
import { readChange } from './change-store.mjs'
import { reviewRoles } from './review-scope.mjs'

const stages = ['REVIEW', 'REWORK', 'DISPUTE', 'READY', 'CLOSED']
const independent = ['PENDING', 'DISPUTED', 'ALIGNED', 'ADJUDICATED']
const reasons = ['SUPPLIER', 'PROCESS', 'EQUIPMENT', 'ALLOCATION', 'LINE', 'EVIDENCE']
const topics = ['balance', 'impurity', 'supply', 'equipment', 'compliance']

function requireValue(ok) {
  if (!ok) throw new TypeError('需要不同档案的有效变更视图')
}

function identifier(value) {
  requireValue(typeof value === 'string' && /^[A-Z]{1,4}[0-9]{1,8}$/.test(value))
  return value
}
function number(value) {
  requireValue(Number.isSafeInteger(value) && value > 0)
  return value
}
function member(value, allowed) {
  requireValue(allowed.includes(value))
  return value
}

function unique(ids) {
  requireValue(Array.isArray(ids) && ids.length > 0 && new Set(ids.map(identifier)).size === ids.length)
}

// Count completed pairs, not votes. Arbitration never erases a disagreement.
// A demo without a journal only describes one observable round.
function pairs(report) {
  const complete = new Set()
  const disputed = new Set()
  function count(key, result) {
    if (result === 'PENDING') return
    complete.add(key)
    if (result === 'DISPUTED' || result === 'ADJUDICATED') disputed.add(key)
  }
  if (report.audit?.length) {
    for (const event of report.audit) {
      if (event.type === 'vote') count(identifier(event.id) + '.' + number(event.round),
        member(event.outcome?.independent, independent))
    }
  } else count('current', report.independent)
  return { completed: complete.size, disputed: disputed.size }
}

// Preserve references to change requests and remediation receipts only. The
// journal also holds access-controlled evidence, opinions and ballot details.
function history(audit = []) {
  const records = []
  const previous = new Map()
  for (const event of audit) {
    if (!['open', 'advance', 'close'].includes(event.type)) continue
    const id = identifier(event.id)
    const to = number(event.target)
    const from = event.type === 'open' ? number(event.from) : previous.get(id) ?? null
    previous.set(id, to)
    const item = { id, type: event.type, from, to, round: number(event.round), ref: identifier(event.ref) }
    if (event.type === 'advance') {
      item.retained = event.retained.length
      item.recheck = event.recheck.length
      item.removed = event.removed.length
    }
    records.push(item)
  }
  return records
}

function projectTask(t, active) {
  const role = member(t.role, reviewRoles)
  const verdict = t.opinion ? member(t.opinion.verdict, ['ACCEPT', 'REWORK', 'REJECT']) : null
  const areas = new Set(t.unresolved.map(key => member(key.split('.')[0], topics)))
  return { role, reviewer: identifier(t.reviewer), step: t.step == null ? null : identifier(t.step),
    disposition: member(t.disposition, ['NEW', 'RETAINED', 'RECHECK', 'CHANGED']),
    verdict, action: active && !verdict ? 'REVIEW' : null, areas: [...areas], unresolved: t.unresolved.length }
}

function project(report) {
  requireValue(report.contract === 'tsi.change/1' && report.authorized === false &&
    typeof report.synthetic === 'boolean' && report.before.version < report.after.version)
  const phase = member(report.stage, stages)
  const stale = report.stale === true || Boolean(report.latest && report.after.hash && report.latest !== report.after.hash)
  const stage = phase === 'CLOSED' ? phase : stale ? 'STALE' : phase
  const tasks = report.tasks.map(t => projectTask(t, !stale && stage !== 'CLOSED'))
  const ownerAction = stage === 'REWORK' ? 'REMEDIATE' : stage === 'READY' && report.canClose ? 'CLOSE' : null
  return {
    dossierId: identifier(report.dossierId), id: identifier(report.id), owner: identifier(report.owner),
    reason: member(report.reason, reasons), synthetic: report.synthetic, round: number(report.round),
    from: number(report.before.version), to: number(report.after.version), stage, stale,
    independent: member(report.independent, independent), pairs: pairs(report),
    progress: { total: tasks.length, accepted: tasks.filter(t => t.verdict === 'ACCEPT').length,
      submitted: tasks.filter(t => t.verdict).length, retained: tasks.filter(t => t.disposition === 'RETAINED').length,
      unresolved: report.unresolved.length },
    ownerAction, tasks, history: history(report.audit)
  }
}

export function projectDesk(reports) {
  requireValue(Array.isArray(reports))
  unique(reports.map(r => r.dossierId))
  const cases = reports.map(project)
  const todos = []
  let completed = 0
  let disputed = 0
  let stale = 0
  let closed = 0
  for (const item of cases) {
    const { dossierId, id, tasks, ownerAction } = item
    completed += item.pairs.completed
    disputed += item.pairs.disputed
    if (item.stage === 'CLOSED') closed++
    if (item.stage === 'STALE') stale++
    if (ownerAction) todos.push({ dossierId, id, role: 'owner', reviewer: item.owner,
      step: null, action: ownerAction, unresolved: item.progress.unresolved })
    for (const { role, reviewer, step, action, unresolved } of tasks) {
      if (action) todos.push({ dossierId, id, role, reviewer, step, action, unresolved })
    }
  }
  const summary = { cases: cases.length, active: cases.length - stale - closed, stale, closed, todos: todos.length,
    independent: { completed, disputed, rate: completed ? disputed / completed : null } }
  return { contract: 'tsi.change-desk/1', authorized: false, cases, todos, summary }
}

export function buildDesk(root, ids) {
  unique(ids)
  return projectDesk(ids.map(id => readChange(root, id)))
}
