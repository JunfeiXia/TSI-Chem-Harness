// SPDX-License-Identifier: Apache-2.0
import { createHmac } from 'node:crypto'
import schema from '../providers/intake.json' with { type: 'json' }
import { reviewDossier } from '../intake.mjs'

const hex = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const id = v => typeof v === 'string' && /^[A-Z]{1,4}[0-9]{1,8}$/.test(v)
const statuses = ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT']

// Explicitly opt fields in. Adding a column to the intake contract must not
// silently expose a new identifier, assessment or free text to a reviewer.
const visible = new Set([
  'site', 'line', 'process', 'start', 'end', 'supplier', 'lot', 'spec', 'amount', 'unit',
  'analyte', 'method', 'low', 'high', 'source', 'from', 'until', 'seq', 'asset', 'residue',
  'min', 'max', 'volumeUnit', 'step', 'state', 'scopeKey'
])

function verified(report) {
  if (report?.contract !== 'tsi.dossier/1' || report.authorized !== false || !hex(report.digest)) {
    throw new TypeError('需要已核验的工程档案')
  }
  const fresh = reviewDossier({ contract: schema.contract, tables: report.tables })
  if (fresh.digest !== report.digest || fresh.dossierId !== report.dossierId || fresh.synthetic !== report.synthetic) {
    throw new TypeError('档案与当前复核摘要不符')
  }
  return fresh
}

function records(report, table) {
  return new Map(report.tables[table].map(row => {
    const fact = Object.fromEntries(Object.entries(row).filter(([k]) => visible.has(k)))
    if (Object.hasOwn(row, 'reviewer')) fact.hasReviewer = row.reviewer !== null
    if (table === 'scope') fact.scopeKey = report.scopes.line
    if (table === 'steps') fact.scopeKey = report.scopes.steps[row.ref]
    return [row.ref, Object.freeze(fact)]
  }))
}

export function makeBallot(before, after, binding, seat, secret) {
  if (!hex(binding) || !hex(secret) || !['A', 'B', 'C'].includes(seat)) throw new TypeError('盲评绑定参数无效')
  const a = verified(before)
  const b = verified(after)
  if (a.dossierId !== b.dossierId || a.synthetic !== b.synthetic ||
      a.tables.scope[0].authorizationRef !== b.tables.scope[0].authorizationRef) {
    throw new TypeError('档案标识或授权范围不一致')
  }
  const facts = []
  for (const { key: table } of schema.sheets) {
    const left = records(a, table)
    const right = records(b, table)
    for (const ref of [...new Set([...left.keys(), ...right.keys()])].sort()) {
      facts.push(Object.freeze({ table, ref, before: left.get(ref) ?? null, after: right.get(ref) ?? null }))
    }
  }
  const code = createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(JSON.stringify(['tsi.ballot/1', binding, seat, a.digest, b.digest, facts])).digest('hex')
  return Object.freeze({ code, facts: Object.freeze(facts) })
}

function ownValue(obj, key) {
  const property = Object.getOwnPropertyDescriptor(obj, key)
  return property?.enumerable ? property.value : undefined
}

// The coordinator regenerates the trusted sheet from the frozen pair. Only
// the answer (never a supplied sheet or reference list) comes from the voter.
export function validateBallot(sheet, answer) {
  if (!hex(sheet?.code) || !Array.isArray(sheet.facts) || !answer ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(answer)) || Reflect.ownKeys(answer).length !== 4) {
    throw new TypeError('答卷字段无效')
  }
  const code = ownValue(answer, 'code')
  const reviewer = ownValue(answer, 'reviewer')
  const status = ownValue(answer, 'status')
  const refs = ownValue(answer, 'refs')
  if (code !== sheet.code || !id(reviewer) || !statuses.includes(status)) throw new TypeError('盲码、复核人或结论无效')
  const allowed = new Set(sheet.facts.map(row => row.ref))
  if (!Array.isArray(refs) || Object.getPrototypeOf(refs) !== Array.prototype || !refs.length ||
      refs.length > allowed.size || Reflect.ownKeys(refs).length !== refs.length + 1) {
    throw new TypeError('引用列表无效')
  }
  const checked = []
  for (let i = 0; i < refs.length; i++) {
    const ref = ownValue(refs, i)
    if (!id(ref) || !allowed.delete(ref)) throw new TypeError('原件编号重复或不在冻结范围')
    checked.push(ref)
  }
  return { code, reviewer, status, refs: checked.sort() }
}
