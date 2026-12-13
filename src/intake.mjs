// SPDX-License-Identifier: Apache-2.0
import schema from './providers/intake.json' with { type: 'json' }
import { day } from './core/review.mjs'
import { fingerprint } from './core/transfer.mjs'
import { lotScopes, reviewLots } from './core/multilot.mjs'

const limits = { scope: 1, steps: 32, sources: 64 }
const validId = /^[A-Z]{1,4}[0-9]{1,8}$/
const keys = schema.sheets.map(s => s.key)
const get = (o, k) => Object.getOwnPropertyDescriptor(o, k)?.value
const fail = (msg, sheet, row, column) => {
  const place = [sheet?.title, row && '第' + row + '行', column?.title].filter(Boolean).join(' · ')
  throw new TypeError((place ? place + ' · ' : '') + msg)
}

function closed(o, names, sheet, row) {
  if (!o || typeof o !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(o)) ||
      Reflect.ownKeys(o).some(k => !names.includes(k) || get(o, k) === undefined ||
        !Object.getOwnPropertyDescriptor(o, k).enumerable)) fail('对象字段不符合模板', sheet, row)
}

function normalize(v, c, sheet, line) {
  if (v == null || v === '') {
    if (c.optional) return null
    fail('必填项缺失', sheet, line, c)
  }
  if (typeof v === 'string') {
    if (c.type === 'code' && validId.test(v)) return v
    if (c.type === 'date' && day(v)) return v
    if (c.type === 'enum' && c.values.includes(v)) return v
    if (c.type === 'scopeKey' && /^[0-9a-f]{24}$/.test(v)) return v
  }
  if (typeof v === 'number' || typeof v === 'string') {
    if (c.type === 'integer' && /^[1-9]\d{0,8}$/.test(String(v))) return Number(v)
    if (c.type === 'decimal' && /^\d{1,12}(?:\.\d{1,6})?$/.test(String(v))) {
      const [whole, fraction = ''] = String(v).split('.')
      const tail = fraction.replace(/0+$/, '')
      return String(Number(whole)) + (tail ? '.' + tail : '')
    }
  }
  fail('类型或取值不符合模板', sheet, line, c)
}

function normalizeTables(tables, locations) {
  closed(tables, keys)
  const rows = {}
  const refs = new Set()
  const lines = new Map()
  for (const sheet of schema.sheets) {
    const { key, columns } = sheet
    const input = get(tables, key)
    if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype || input.length > (limits[key] ?? 256) ||
        Reflect.ownKeys(input).length !== input.length + 1) fail('表缺失或行数不符合要求', sheet)
    if (input.length < (key === 'steps' ? 2 : ['scope', 'sources', 'uses'].includes(key) ? 1 : 0)) {
      fail('记录数不足', sheet)
    }
    rows[key] = Array.from({ length: input.length }, (_, i) => {
      const line = locations?.[key]?.[i] ?? i + 1
      const raw = get(input, i)
      closed(raw, columns.map(c => c.key), sheet, line)
      const row = Object.fromEntries(columns.map(c => [c.key, normalize(get(raw, c.key), c, sheet, line)]))
      if (refs.has(row.ref)) fail('原件编号重复', sheet, line, columns[0])
      refs.add(row.ref)
      lines.set(row.ref, line)
      if (row.from > row.until || row.start > row.end || row.min > row.max) fail('区间上下限倒置', sheet, line)
      if ('low' in row) {
        const count = [row.analyte, row.method, row.low, row.high].filter(x => x != null).length
        if (count !== 0 && count !== 4) fail('杂质编号、方法及上下限须成组填写', sheet, line)
        if (Number(row.high) > 100 || Number(row.low) > Number(row.high)) fail('百分数区间无效', sheet, line)
      }
      return row
    }).sort((a, b) => key === 'steps' ? a.seq - b.seq : (a.ref > b.ref) - (a.ref < b.ref))
  }
  const reject = (key, r, msg) => fail(msg, schema.sheets.find(s => s.key === key), lines.get(r.ref))
  const { scope: [scope], sources, steps, uses } = rows
  if ((scope.kind === 'synthetic') !== (scope.authorizationRef === null)) {
    reject('scope', scope, '仅脱敏资料必须填写匿名授权档案号')
  }
  const lots = new Map()
  for (const row of [...sources, ...steps]) {
    if (lots.has(row.lot)) reject(row.seq ? 'steps' : 'sources', row, '批号必须唯一')
    lots.set(row.lot, row.seq ?? 0)
  }
  const order = new Map(steps.map((s, i) => {
    if (s.seq !== i + 1) reject('steps', s, '顺序号必须从 1 开始且连续唯一')
    return [s.ref, s.seq]
  }))
  for (const u of rows.supply) {
    if (!sources.some(s => s.ref === u.source)) reject('supply', u, '未知来料记录号')
  }
  for (const key of ['equipment', 'inspections', 'uses']) {
    for (const row of rows[key]) if (!order.has(row.step)) reject(key, row, '未知工序')
  }
  for (const u of uses) {
    if (!lots.has(u.lot)) reject('uses', u, '未知领用批号')
    if (lots.get(u.lot) >= order.get(u.step)) reject('uses', u, '不能领用本步或后续工序的批次')
  }
  for (const step of steps) {
    if (!uses.some(u => u.step === step.ref)) reject('steps', step, '缺少领用记录')
  }
  return rows
}

export function reviewDossier(input, locations) {
  closed(input, ['contract', 'tables'])
  if (get(input, 'contract') !== schema.contract) fail('不支持的档案契约')
  const tables = normalizeTables(get(input, 'tables'), locations)
  const { dossierId, kind } = tables.scope[0]
  const { status, domains, findings } = reviewLots(tables)
  const report = { contract: 'tsi.dossier/1', dossierId, synthetic: kind === 'synthetic',
    authorized: false, tables, scopes: lotScopes(tables), status, domains, findings }
  return { ...report, digest: fingerprint(report) }
}
