// SPDX-License-Identifier: Apache-2.0
import { types } from 'node:util'
import { fingerprint } from './transfer.mjs'
import { diffDossiers, journal } from './revisions.mjs'
import { reviewRoles, reviewScopes } from './review-scope.mjs'
import { makeBallot, validateBallot } from './independent.mjs'

const seats = ['A', 'B', 'C']
const ids = ['owner', ...reviewRoles, ...seats]
const reasons = {
  ACCEPT: ['SUPPORTED'], REWORK: ['MISSING', 'SCOPE', 'CLARIFY'], REJECT: ['CONTRADICTION', 'OBJECTION']
}
for (const values of Object.values(reasons)) Object.freeze(values)
export const opinionReasons = Object.freeze(reasons)
const { validId, validHash } = journal
const check = (ok, message = '变更记录字段或取值无效') => { if (!ok) throw new TypeError(message) }

// The exported local API accepts data only, including when not called via JSON files.
export function checkData(obj, depth = 0) {
  check(depth < 8 && !types.isProxy(obj))
  if (typeof obj === 'string') return check(obj.length <= 128)
  check(obj && typeof obj === 'object')
  const array = Array.isArray(obj)
  check(array ? Object.getPrototypeOf(obj) === Array.prototype && obj.length <= 2048 :
    [Object.prototype, null].includes(Object.getPrototypeOf(obj)))
  const keys = Object.keys(obj)
  check(keys.length <= 2048 && Reflect.ownKeys(obj).length === keys.length + Number(array))
  if (array) check(keys.length === obj.length && keys.every((k, i) => k === String(i)))
  for (const k of keys) checkData(Object.getOwnPropertyDescriptor(obj, k).value, depth + 1)
}
function shape(value, keys) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k)))
}
function opinions(state, action) {
  shape(action, ['type', 'binding', 'role', 'reviewer', 'items'])
  const { role, reviewer, items } = action
  check(reviewRoles.includes(role) && reviewer === state.team[role], '不属于指派岗位')
  check(Array.isArray(items) && items.length > 0)
  const pending = new Map()
  for (const item of items) {
    shape(item, ['task', 'digest', 'verdict', 'reason', 'refs', 'noteRef'])
    const task = state.tasks.find(t => t.id === item.task)
    check(task && task.role === role && task.digest === item.digest, '任务范围或岗位不符')
    check(!task.opinion && !pending.has(task), '任务已有意见')
    check(typeof item.verdict === 'string' && Object.hasOwn(reasons, item.verdict) &&
      reasons[item.verdict].includes(item.reason))
    check(validId(item.noteRef) && Array.isArray(item.refs) && item.refs.length > 0 &&
      item.refs.every(r => task.refs.includes(r)) && new Set(item.refs).size === item.refs.length,
    '意见须引用任务内的原件与意见单号')
    check(item.verdict !== 'ACCEPT' || !task.unresolved.length, '任务有未决事项')
    pending.set(task, { ...item, reviewer, binding: state.binding,
      version: state.target.version, versionHash: state.target.hash })
  }
  for (const [task, opinion] of pending) task.opinion = opinion
}
export function reviewOutcome(votes) {
  const { A, B, C } = votes
  if (!A || !B) return { independent: 'PENDING', verdict: null }
  if (C) return { independent: 'ADJUDICATED', verdict: C.status }
  if (A.status !== B.status || A.refs.join(',') !== B.refs.join(',')) {
    return { independent: 'DISPUTED', verdict: null }
  }
  return { independent: 'ALIGNED', verdict: A.status }
}

export function ballotFor(state, seat) {
  check(seats.includes(seat) && !state.closed && !state.votes[seat], '席位无效或已交卷')
  if (seat === 'C') check(reviewOutcome(state.votes).independent === 'DISPUTED', '尚无分歧需要仲裁')
  return makeBallot(state.base.report, state.target.report, state.binding, seat, state.secret)
}

function transition(state, next) {
  const old = state.tasks ?? []
  check(validHash(next.hash) && next.version > state.base.version, '目标版本必须晚于基线')
  const before = state.base.report
  const after = next.report
  const authors = new Set([before, after].flatMap(r => Object.values(r.tables).flat().map(o => o.reviewer)))
  check(seats.every(seat => !authors.has(state.team[seat])), '独立复核人与原件复核人须分离')
  state.diff = diffDossiers(before, after)
  state.target = next
  state.binding = fingerprint(['tsi.change-round/1', state.id, state.base.hash, next.hash,
    state.requestRef, state.team, state.reason, state.round, fingerprint(state.secret)])
  state.votes = {}
  const current = reviewScopes(after)
  state.removed = old.filter(t => !current.some(n => n.id === t.id)).map(t => t.id)
  state.tasks = current.map(task => {
    const prior = old.find(t => t.id === task.id)
    const unchanged = prior?.digest === task.digest
    const carry = unchanged && prior.opinion?.verdict === 'ACCEPT' && !task.unresolved.length
    return { ...task, reviewer: state.team[task.role],
      disposition: carry ? 'RETAINED' : !prior ? 'NEW' : unchanged ? 'RECHECK' : 'CHANGED',
      previous: prior?.opinion?.noteRef ?? null, opinion: carry ? prior.opinion : null }
  })
}

export function beginChange(action, lookup, secret) {
  shape(action, ['type', 'id', 'from', 'to', 'requestRef', 'reason', 'team'])
  const { id, from, to, requestRef, reason, team } = action
  shape(team, ids)
  check(action.type === 'open' && validId(id) && validId(requestRef) &&
    validHash(from) && validHash(to) && validHash(secret))
  check(['SUPPLIER', 'PROCESS', 'EQUIPMENT', 'ALLOCATION', 'LINE', 'EVIDENCE'].includes(reason))
  check(ids.every(k => validId(team[k])) && new Set(Object.values(team)).size === ids.length,
    '申请人、专业评审及独立席位须互异')
  const state = { id, base: lookup(from), requestRef, reason, team, round: 1, secret, closed: null }
  transition(state, lookup(to))
  return state
}

// Mutate only a disposable in-memory replay. The journal is published after
// the whole command has passed validation, never one task at a time.
export function applyChange(state, action, lookup) {
  check(!state.closed, '变更已关闭')
  if (action.type === 'vote') {
    shape(action, ['type', 'answer'])
    const seat = seats.find(s => state.team[s] === action.answer?.reviewer)
    const sheet = ballotFor(state, seat)
    state.votes[seat] = validateBallot(sheet, action.answer)
    return
  }
  check(action.binding === state.binding, '变更轮次或档案版本不符')
  if (action.type === 'opinion') return opinions(state, action)
  check(action.owner === state.team.owner, '需要变更申请人登记')
  if (action.type === 'advance') {
    shape(action, ['type', 'owner', 'binding', 'to', 'responseRef'])
    check(validHash(action.to) && validId(action.responseRef))
    const next = lookup(action.to)
    check(next.parent === state.target.hash, '请逐版复核，不得跳过中间版本')
    state.round++
    transition(state, next)
    return
  }
  shape(action, ['type', 'owner', 'binding', 'recordRef'])
  check(action.type === 'close' && validId(action.recordRef))
  check(readiness(state).canClose, '仍有未决事项或复核未完成')
  state.closed = { owner: action.owner, recordRef: action.recordRef, binding: state.binding }
}

function readiness(state) {
  const { independent, verdict } = reviewOutcome(state.votes)
  const unresolved = state.diff.unresolved.map(f => f.id)
  const pending = state.tasks.filter(t => t.opinion?.verdict !== 'ACCEPT')
  const blocked = unresolved.length || state.target.report.status !== 'REVIEWABLE' ||
    pending.some(t => t.opinion) || (verdict && verdict !== 'REVIEWABLE')
  const stage = state.closed ? 'CLOSED' : blocked ? 'REWORK' : independent === 'DISPUTED' ? 'DISPUTE' :
    pending.length || !verdict ? 'REVIEW' : 'READY'
  return { stage, independent, verdict, unresolved, canClose: stage === 'READY',
    pendingRoles: [...new Set(pending.map(t => t.role))], recheck: pending.length,
    retained: state.tasks.filter(t => t.disposition === 'RETAINED').length }
}

const version = r => ({ version: r.version, hash: r.hash, digest: r.digest, status: r.report.status })
export function viewChange(state) {
  const { base, target, diff, id, round, reason, binding, requestRef, team, tasks, removed, closed } = state
  const { directSteps, downstreamSteps, affectedSteps, globalChanged, changes } = diff
  return { contract: 'tsi.change/1', id, dossierId: target.dossierId, synthetic: target.synthetic,
    authorized: false, reason, requestRef, owner: team.owner, round, binding, closed,
    before: version(base), after: version(target), directSteps, downstreamSteps, affectedSteps, globalChanged,
    changes, tasks, removed, ...readiness(state), submitted: seats.filter(s => state.votes[s]) }
}
