// SPDX-License-Identifier: Apache-2.0
import { types } from 'node:util'
import { day, token } from './review.mjs'
import { journal } from './revisions.mjs'

export const projectPolicy = 'synthetic-project/1'
const { validId, validHash } = journal
const stages = ['route', 'lab', 'pilot', 'industrial', 'transfer', 'change']
const kinds = ['literature', 'experiment', 'equipment', 'material', 'quality', 'compliance', 'process']
const outcomes = { design: ['hypothesis'], plan: ['planned'], results: ['observed', 'failed', 'inconclusive'] }
const phases = Object.keys(outcomes)
const positive = n => Number.isSafeInteger(n) && n >= 1 && n <= 99999999
const text = (s, max = 256) => token(s) && s.length <= max && s.isWellFormed() &&
  !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s)
const maybe = (v, check) => v === null || check(v)

function requireValue(ok, message) {
  if (!ok) throw new TypeError(message)
}

// Canonical key order, no getters, implicit fields, prototypes or sparse lists.
function fields(value, shape) {
  const keys = shape.split(' ')
  const message = '项目字段缺失或与模板不符'
  requireValue(value && !types.isProxy(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).length === keys.length, message)
  return Object.fromEntries(keys.map(k => {
    const item = Object.getOwnPropertyDescriptor(value, k)
    requireValue(item?.enumerable && item.value !== undefined, message)
    return [k, item.value]
  }))
}

function list(items, max, convert) {
  const message = '项目列表格式或长度不符'
  requireValue(!types.isProxy(items) && Array.isArray(items) && items.length <= max &&
    Reflect.ownKeys(items).length === items.length + 1, message)
  const ids = new Set()
  return Array.from({ length: items.length }, (_, i) => {
    const desc = Object.getOwnPropertyDescriptor(items, String(i))
    requireValue(desc?.enumerable && desc.value !== undefined, message)
    const entry = convert(desc.value)
    const key = entry.id ?? entry
    requireValue(!ids.has(key), '项目列表存在重复编号或用途')
    ids.add(key)
    return entry
  }).sort((a, b) => {
    const x = a.id ?? a, y = b.id ?? b
    return (x > y) - (x < y)
  })
}

function request(value) {
  const r = fields(value, 'id stage operator contractor asOf spec scale route routeVersion process processVersion site line start end dossier')
  requireValue([r.id, r.operator, r.spec, r.route, r.process, r.site, r.line].every(validId) &&
    maybe(r.contractor, validId) && stages.includes(r.stage) && positive(r.routeVersion) &&
    positive(r.processVersion), '请检查请求编号、活动阶段和版本')
  requireValue(day(r.asOf) && day(r.start) && day(r.end) && r.start <= r.end, '请求日期无效')
  const scale = fields(r.scale, 'amount unit')
  requireValue(typeof scale.amount === 'string' && /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(scale.amount) &&
    /[1-9]/.test(scale.amount) && ['g', 'kg', 'L'].includes(scale.unit), '目标规模无效')
  if (scale.amount.includes('.')) scale.amount = scale.amount.replace(/0+$/, '').replace(/\.$/, '')
  r.scale = scale
  if (r.dossier !== null) {
    r.dossier = fields(r.dossier, 'id version hash')
    requireValue(validId(r.dossier.id) && positive(r.dossier.version) && validHash(r.dossier.hash), '无效档案版本')
  }
  return r
}

function source(value) {
  const s = fields(value, 'id version kind locator content uses from until withdrawnOn')
  requireValue(validId(s.id) && positive(s.version) && kinds.includes(s.kind) && text(s.locator) &&
    text(s.content, 4096) && day(s.from) && day(s.until) && s.from <= s.until &&
    maybe(s.withdrawnOn, day), '请检查来源编号、版本、原文、出处和有效期')
  s.uses = list(s.uses, phases.length, v => {
    requireValue(phases.includes(v), '来源用途无效')
    return v
  })
  requireValue(s.uses.length, '来源用途不能为空')
  return s
}

function activity(value, r) {
  const a = fields(value, 'id phase on step batch outcome note sources')
  requireValue(validId(a.id) && text(a.note) && day(a.on) && a.on <= r.asOf &&
    maybe(a.step, validId), '请检查活动编号、内容、日期和工序')
  requireValue(phases.includes(a.phase) && outcomes[a.phase].includes(a.outcome) &&
    (a.phase === 'results' ? validId(a.batch) : a.batch === null), '设计、计划、实绩和批号不匹配')
  a.sources = list(a.sources, 128, v => {
    requireValue(validId(v), '活动来源编号无效')
    return v
  })
  requireValue(a.sources.length, '活动必须注明来源')
  return a
}

export function normalizeProject(value) {
  const input = fields(value, 'contract synthetic project request sources activities')
  requireValue(input.contract === 'tsi.project/1' && input.synthetic === true, '仅支持虚构项目')
  const p = fields(input.project, 'id name owner product purpose state')
  requireValue([p.id, p.owner, p.product].every(validId) && text(p.name) && text(p.purpose) &&
    ['active', 'paused', 'archived'].includes(p.state), '项目身份、用途或状态无效')
  input.project = p
  if (input.request !== null) {
    requireValue(p.state === 'active', '暂停或归档时不得提交请求')
    input.request = request(input.request)
  }
  input.sources = list(input.sources, input.request ? 128 : 0, source)
  input.activities = list(input.activities, input.request ? 256 : 0, a => activity(a, input.request))
  return input
}

// Evaluate rights at the requested reference date. This is not a forecast of
// coverage during the pilot window or a substitute for the dossier findings.
export function projectGaps({ request: r, activities, sources }, revision) {
  const scope = revision?.report.tables.scope[0]
  if (r?.dossier) {
    requireValue(revision?.synthetic === true && revision.dossierId === r.dossier.id &&
      revision.version === r.dossier.version && revision.hash === r.dossier.hash &&
      ['site', 'line', 'process', 'start', 'end'].every(k => scope[k] === r[k]), '档案版本或范围与请求不一致')
  } else requireValue(revision === null, '请求未绑定档案')
  const steps = new Set(revision?.report.tables.steps.map(s => s.ref))
  const records = new Map(sources.map(s => [s.id, s]))
  const cited = new Set()
  const gaps = []
  for (const a of activities) {
    requireValue(a.step === null || steps.has(a.step), '活动引用了未知工序')
    for (const id of a.sources) {
      const s = records.get(id)
      requireValue(s, '活动引用了未知来源')
      cited.add(id)
      const gap = reason => gaps.push({ activity: a.id, source: id, reason })
      if (!s.uses.includes(a.phase)) gap('use_not_allowed')
      if (s.from > r.asOf || s.until < r.asOf) gap('out_of_window')
      if (s.withdrawnOn !== null && s.withdrawnOn <= r.asOf) gap('withdrawn')
    }
  }
  requireValue(cited.size === records.size, '存在未被活动引用的来源')
  return gaps
}
