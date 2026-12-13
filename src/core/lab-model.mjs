// SPDX-License-Identifier: Apache-2.0
import { day } from './review.mjs'
import { types } from 'node:util'
import { journal } from './revisions.mjs'
import { fields, list, positive, requireValue } from './project-fields.mjs'

const { validId } = journal
const operations = ['reaction', 'isolation', 'purification', 'blending', 'finishing']
const criteria = 'metric method methodVersion basis unit'

export function checkMethod(row) {
  requireValue(['yield', 'assay', 'impurity'].includes(row.metric) && validId(row.method) &&
    positive(row.methodVersion) && ['mass', 'area', 'molar', 'dry'].includes(row.basis) &&
    ['%', 'ppm'].includes(row.unit), '分析指标、方法、计量基准或单位无效')
  if (Object.hasOwn(row, 'analyte')) requireValue(validId(row.analyte), '分析对象编号无效')
}

function port(value) {
  const p = fields(value, 'port material from')
  requireValue(validId(p.port) && validId(p.material) && (p.from === null || validId(p.from)), '工序输入端口无效')
  return p
}

// Each step produces one named material. Multiple downstream ports can
// reference that output. This models topology, not a quantity allocation.
function route(rows, product) {
  const steps = list(rows, 32, value => {
    const s = fields(value, 'id operation output inputs')
    requireValue(validId(s.id) && validId(s.output) && operations.includes(s.operation), '工序或输出无效')
    s.inputs = list(s.inputs, 16, port, p => p.port)
    requireValue(s.inputs.length, '工序缺少输入端口')
    return s
  })
  const byId = new Map(steps.map(s => [s.id, s]))
  const sinks = new Set(byId.keys())
  for (const step of steps) {
    for (const p of step.inputs) {
      if (p.from === null) continue
      requireValue(byId.get(p.from)?.output === p.material, '上游工序缺失或端口物料不一致')
      sinks.delete(p.from)
    }
  }
  const ordered = []
  const seen = new Set()
  while (ordered.length < steps.length) {
    const next = steps.find(s => !seen.has(s.id) && s.inputs.every(p => p.from === null || seen.has(p.from)))
    requireValue(next, '工序不能循环引用')
    ordered.push(next)
    seen.add(next.id)
  }
  requireValue(sinks.size === 1 && ordered.at(-1).output === product, '路线必须汇入唯一的项目产品出口')
  return ordered
}

// Scaled integers keep rounding independent of floating-point evaluation.
// Each level of the hierarchy is rounded once to six decimal places.
export function micros(value) {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(6, '0'))
}

export function decimal(value) {
  const s = String(value).padStart(7, '0')
  return (s.slice(0, -6) + '.' + s.slice(-6)).replace(/0+$/, '').replace(/\.$/, '')
}

function batchRows(rows, activities, sources) {
  const results = new Map(activities.filter(a => a.phase === 'results').map(a => [a.id, a]))
  const records = new Map(sources.map(s => [s.id, s]))
  const batches = list(rows, 128, value => {
    const b = fields(value, 'id activity startedOn repeatOf')
    const a = results.get(b.activity)
    requireValue(validId(b.id) && a?.batch === b.id && day(b.startedOn) && b.startedOn <= a.on,
      '试验批、实绩或起止日不匹配')
    requireValue(a.sources.every(id => ['experiment', 'quality'].includes(records.get(id)?.kind)),
      '小试实绩必须引用试验或质量原件')
    return b
  })
  requireValue(results.size === batches.length, '每条小试实绩必须对应一个试验批')
  const lookup = new Map(batches.map(b => [b.id, b]))
  for (const b of batches) {
    const seen = new Set([b.id])
    let current = b
    while (current.repeatOf !== null) {
      const prior = lookup.get(current.repeatOf)
      requireValue(prior && !seen.has(prior.id) && results.get(prior.activity).on <= current.startedOn,
        '独立复试的前序批号或日期无效')
      seen.add(prior.id)
      current = prior
    }
  }
  return { batches, lookup, results }
}

export function normalizeLab({ lab, project, request, sources, activities }) {
  requireValue(request?.stage === 'lab' && request.dossier === null, '小试数据须绑定独立的小试请求')
  const value = fields(lab, 'steps target batches samples measurements')
  const steps = route(value.steps, project.product)
  const hasStep = id => steps.some(s => s.id === id)
  const named = value.target && !types.isProxy(value.target) && Object.hasOwn(value.target, 'analyte')
  const columns = named ? criteria + ' analyte' : criteria
  const target = fields(value.target, 'step ' + columns)
  checkMethod(target)
  requireValue(hasStep(target.step), '比较目标引用了未知工序')
  const { batches, lookup, results } = batchRows(value.batches, activities, sources)
  const samples = list(value.samples, 512, row => {
    const s = fields(row, 'id batch step on')
    const batch = lookup.get(s.batch)
    const activity = batch && results.get(batch.activity)
    requireValue(validId(s.id) && activity && hasStep(s.step) && day(s.on) &&
      (activity.step === null || activity.step === s.step) &&
      batch.startedOn <= s.on && s.on <= activity.on, '样品批次、工序或采样日期无效')
    return s
  })
  const sampleIndex = new Map(samples.map(s => [s.id, s]))
  const measurements = list(value.measurements, 2048, row => {
    const m = fields(row, 'id sample on ' + columns + ' value source')
    const s = sampleIndex.get(m.sample)
    const a = s && results.get(lookup.get(s.batch).activity)
    requireValue(validId(m.id) && s && day(m.on) && s.on <= m.on && m.on <= a.on &&
      a.sources.includes(m.source), '测量的样品、日期或原件不属于本批记录')
    checkMethod(m)
    requireValue(typeof m.value === 'string' && /^(0|[1-9]\d{0,6})(\.\d{1,6})?$/.test(m.value) &&
      micros(m.value) <= (m.unit === '%' ? 100000000n : 1000000000000n), '分析数值格式或范围无效')
    m.value = decimal(micros(m.value))
    return m
  })
  return { steps, target, batches, samples, measurements }
}
