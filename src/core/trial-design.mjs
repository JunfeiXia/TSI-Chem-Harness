// SPDX-License-Identifier: Apache-2.0
import { randomBytes } from 'node:crypto'
import { types, isDeepStrictEqual } from 'node:util'
import { trialCases } from '../providers/trial.mjs'
import { trialIds, trialPilot, trialReview } from '../trial.mjs'
import { assistChange, validateAssist } from './assistant.mjs'
import { makeBallot, validateBallot } from './independent.mjs'
import { fingerprint } from './transfer.mjs'

const reviewers = ['V101', 'V102', 'V103', 'V104']
const pairs = [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2]]
const titles = {
  'balance.step': '工序收支', 'balance.allocation': '批次分配', impurity: '杂质交接',
  'supply.source': '来料原件', 'supply.qualification': '供应资质',
  'equipment.fit': '设备能力', 'equipment.inspection': '检验时段', 'compliance.scope': '整线依据'
}
export function ensure(ok) {
  if (!ok) throw new TypeError('试评范围、分组或答卷无效')
}

let reference
export function suite() {
  if (!reference) {
    const rows = trialCases()
    const digest = fingerprint(rows)
    const keys = Object.fromEntries(rows.map(({ id, expected }) => [id, expected]))
    reference = { digest, keys }
  }
  return structuredClone(reference)
}

// Each block uses every pair of raters once as the assisted pair. Hence a
// reviewer sees a case only once and works equally often in either condition.
function assignments(ids, salt) {
  const order = (list, key) => list.map(item => [fingerprint([salt, key, item]), item])
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, item]) => item)
  const shuffled = order(ids, 'cases')
  const map = new Map()
  for (let start = 0; start < ids.length; start += 6) {
    order(pairs, start).forEach((pair, i) => map.set(shuffled[start + i], pair))
  }
  return reviewers.flatMap((reviewer, r) => {
    const part = assisted => order(ids.filter(id => map.get(id).includes(r) === assisted), reviewer)
    const first = part(r % 2 === 0)
    const second = part(r % 2 !== 0)
    return first.flatMap((id, i) => [id, second[i]]).map((id, j) => ({
      id, reviewer, index: j + 1, arm: map.get(id).includes(r) ? 'assisted' : 'manual'
    }))
  })
}

export const scriptKey = fingerprint('tsi.trial/1 scripted control')
export function createPlan({ pilot = false, briefs, mode = 'field', secret = randomBytes(32).toString('hex') } = {}) {
  ensure(['field', 'scripted', 'proxy'].includes(mode) && typeof pilot === 'boolean')
  ensure(typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret) && (mode === 'scripted') === (secret === scriptKey))
  const ids = pilot ? trialPilot() : trialIds()
  const frozen = briefs ?? ids.map(assistChange)
  plainList(frozen, ids.length)
  ensure(frozen.length === ids.length)
  const approved = Array.from(frozen, (brief, i) => {
    const value = validateAssist(brief)
    ensure(value.caseId === ids[i])
    return value
  })
  ensure(new Set(approved.map(b => b.mode)).size === 1)
  const { digest } = suite()
  const binding = fingerprint(['tsi.trial/1', mode, digest, ids, reviewers, approved.map(b => b.digest), fingerprint(secret)])
  return { contract: 'tsi.trial/1', mode, synthetic: true, authorized: false, pilot,
    suiteDigest: digest, ids, secret, briefs: approved, binding }
}

export function verifyPlan(plan) {
  const rebuilt = createPlan(plan)
  ensure(isDeepStrictEqual(plan, rebuilt))
  return rebuilt
}

function question({ id }) {
  const parts = id.split('.')
  const topic = parts[0] === 'impurity' ? parts[0] : parts.slice(0, 2).join('.')
  ensure(Object.hasOwn(titles, topic))
  return { id, label: titles[topic] + (topic === 'compliance.scope' ? '' : ' · ' + parts.at(-1)) }
}

function guidance(brief) {
  return { summary: brief.summary, impact: brief.impact,
    gaps: brief.gaps.map(({ id, explanation, refs }) => ({ id, explanation, refs })),
    actions: brief.actions.map(({ role, action, refs }) => ({ role, action, refs })) }
}

// Blinded packets never include a suite ID, label, answer, group name,
// reviewer ID, model provider or hidden markup containing the other arm.
export function issue(plan) {
  const { ids, binding, secret, briefs } = verifyPlan(plan)
  const pool = new Map(ids.map((id, i) => {
    const { before, after } = trialReview(id)
    const checks = after.findings.map(question).sort((a, b) => a.id.localeCompare(b.id, 'en'))
    const hint = guidance(briefs[i])
    ensure(![before, after].some(d => Object.values(d.tables).flat().some(r => reviewers.includes(r.reviewer))))
    return [id, { before, after, checks, hint }]
  }))
  return assignments(ids, secret).map(slot => {
    const { before, after, checks, hint } = pool.get(slot.id)
    const brief = slot.arm === 'manual' ? null : hint
    const scoped = fingerprint([binding, slot, checks, brief])
    const { code, facts } = makeBallot(before, after, scoped, 'A', secret)
    return { ...slot, mode: plan.mode, packet: { code, facts, ...structuredClone({ checks, brief }) } }
  })
}

export function plainList(value, limit) {
  ensure(!types.isProxy(value) && Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype &&
    value.length <= limit && Reflect.ownKeys(value).length === value.length + 1)
  for (let i = 0; i < value.length; i++) {
    const prop = Object.getOwnPropertyDescriptor(value, i)
    ensure(prop?.enumerable && Object.hasOwn(prop, 'value'))
  }
}

function plain(value, depth = 0) {
  if (value === null || typeof value === 'string' || Number.isSafeInteger(value)) return
  ensure(depth < 2 && value && typeof value === 'object' && !types.isProxy(value))
  const list = Array.isArray(value)
  if (list) ensure(Object.getPrototypeOf(value) === Array.prototype && value.length < 512)
  else ensure(!depth && [null, Object.prototype].includes(Object.getPrototypeOf(value)))
  const keys = Object.keys(value)
  ensure(keys.length + Number(list) === Reflect.ownKeys(value).length)
  if (list) ensure(keys.length === value.length && keys.every((k, i) => k === String(i)))
  for (const key of keys) plain(Object.getOwnPropertyDescriptor(value, key).value, depth + 1)
}

export function validateAnswer(slots, input) {
  plain(input)
  const keys = ['code', 'reviewer', 'status', 'refs', 'blocks', 'unresolved', 'elapsedMs', 'confidence']
  ensure(input && Object.keys(input).length === keys.length && keys.every(k => Object.hasOwn(input, k)))
  const { code, reviewer, status, refs, elapsedMs, confidence } = input
  const slot = slots.find(s => s.packet.code === code)
  ensure(slot && reviewer === slot.reviewer && Number.isInteger(confidence) && confidence >= 1 && confidence <= 5)
  ensure((slot.mode === 'proxy' && elapsedMs === null) || (Number.isSafeInteger(elapsedMs) && elapsedMs > 0))
  const base = validateBallot(slot.packet, { code, reviewer, status, refs })
  function subset(ids, domain) {
    ensure(Array.isArray(ids) && new Set(ids).size === ids.length && ids.every(k => domain.includes(k)))
    return ids.toSorted()
  }
  const unresolved = subset(input.unresolved, slot.packet.checks.map(x => x.id))
  const blocks = subset(input.blocks, unresolved)
  ensure(status === (blocks.length ? 'CONFLICT' : unresolved.length ? 'NEEDS_REVIEW' : 'REVIEWABLE'))
  return { ...base, unresolved, blocks, elapsedMs, confidence }
}
