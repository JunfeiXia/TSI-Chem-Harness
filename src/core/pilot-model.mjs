// SPDX-License-Identifier: Apache-2.0
import { types } from 'node:util'
import { day } from './review.mjs'
import { journal } from './revisions.mjs'
import { obligations } from './compliance.mjs'
import { fields, list, positive, requireValue } from './project-fields.mjs'
import { checkMethod, decimal, micros } from './lab-model.mjs'
import { fingerprint } from './transfer.mjs'

const { validId, validHash } = journal
const byRef = row => row.ref
const states = ['verified', 'rejected', 'withdrawn']

// Scope is a binding, not a signature or a finding. Never refresh a supplied
// proof when the caller changes facilities, lines, dates or either input.
export function pilotScope({ project, request: r, pilot }) {
  return fingerprint(['tsi.pilot-scope/1', project.id, project.owner, r.id, r.operator, r.contractor, r.spec,
    r.route, r.routeVersion, r.process, r.processVersion, r.site, r.line, r.start, r.end,
    r.scale.amount, r.scale.unit, r.dossier.hash, pilot.lab.hash])
}

function mapping(value) {
  const m = fields(value, 'id labStep ports')
  requireValue(validId(m.id) && validId(m.labStep), '工序映射编号无效')
  m.ports = list(m.ports, 128, row => {
    const p = fields(row, 'use port material')
    requireValue(Object.values(p).every(validId), '物料端口映射无效')
    return p
  }, p => p.use)
  return m
}

function quality(value) {
  if (value === null) return null
  const named = value && !types.isProxy(value) && Object.hasOwn(value, 'analyte')
  const q = fields(value, 'ref scope step metric method methodVersion basis unit min max' + (named ? ' analyte' : ''))
  requireValue(validId(q.ref) && validHash(q.scope) && validId(q.step), '质量要求缺少来源、范围或工序')
  checkMethod(q)
  for (const key of ['min', 'max']) {
    const s = q[key]
    requireValue(typeof s === 'string' && /^(0|[1-9]\d{0,6})(\.\d{1,6})?$/.test(s) &&
      micros(s) <= (q.unit === '%' ? 100000000n : 1000000000000n), '质量区间无效')
    q[key] = decimal(micros(s))
  }
  requireValue(micros(q.min) <= micros(q.max), '质量区间上下限倒置')
  return q
}

function slot(value, booked) {
  const row = fields(value, (booked ? 'ref' : 'event asset') + ' start end load')
  requireValue((booked ? validId(row.ref) : validId(row.event) && validId(row.asset)) &&
    [row.start, row.end, row.load].every(positive) && row.start <= row.end, '时隙或资源负荷无效')
  return row
}

function schedule(value) {
  if (value === null) return null
  const p = fields(value, 'ref scope state slots capacity tasks reservations')
  requireValue(validId(p.ref) && validHash(p.scope) && states.includes(p.state) &&
    positive(p.slots) && positive(p.capacity), '排程依据或容量无效')
  p.tasks = list(p.tasks, 32, v => slot(v, false), t => t.event)
  p.reservations = list(p.reservations, 128, v => slot(v, true), byRef)
  return p
}

function proof(value) {
  const c = fields(value, 'ref scope item applicability state from until')
  requireValue(validId(c.ref) && validHash(c.scope) && obligations.some(o => o.id === c.item) &&
    ['applies', 'not_applicable', 'unknown'].includes(c.applicability) && (states.includes(c.state) ||
    c.state === 'receipt') && day(c.from) && day(c.until) && c.from <= c.until, '合规事项、依据或日期无效')
  return c
}

export function normalizePilot({ request, pilot }) {
  requireValue(request?.stage === 'pilot' && request.dossier, '中试请求须绑定工程档案')
  const p = fields(pilot, 'lab mapping quality plan compliance')
  p.lab = fields(p.lab, 'version hash')
  requireValue(positive(p.lab.version) && validHash(p.lab.hash), '小试版本或哈希无效')
  p.mapping = list(p.mapping, 32, mapping)
  p.quality = quality(p.quality)
  p.plan = schedule(p.plan)
  p.compliance = list(p.compliance, 64, proof, byRef)
  const refs = [p.quality, p.plan, ...(p.plan?.reservations ?? []), ...p.compliance].filter(Boolean).map(byRef)
  requireValue(new Set(refs).size === refs.length, '联审材料编号重复')
  return p
}
