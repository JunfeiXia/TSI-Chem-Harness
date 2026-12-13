// SPDX-License-Identifier: Apache-2.0
import { obligations } from './compliance.mjs'
import { massTicks } from './handoff.mjs'
import { micros } from './lab-model.mjs'
import { pilotScope } from './pilot-model.mjs'
import { requireValue } from './project-fields.mjs'
import { summarize } from './review.mjs'
import { checkSlots } from './schedule.mjs'
import { fingerprint } from './transfer.mjs'

export const pilotReasons = Object.freeze({
  lab_current: '所引版本为对应小试请求的当前版', lab_compiled: '小试交接材料已齐备',
  lab_pending: '小试交接仍有未决批次或缺少依据',
  lab_not_ready_at_start: '小试判定日晚于中试窗口开始日',
  lab_superseded: '同一小试请求已有新版', lab_window_gap: '小试来源已撤回或未覆盖判定日及中试窗口',
  request_gap: '中试活动引用的来源存在缺口', mapping_complete: '工序和端口映射完整',
  incomplete_mapping: '工序或端口未能逐一对应', material_mismatch: '物料或上游批次与端口不一致',
  scale_matched: '目标质量与最终产出一致', scale_mismatch: '目标规模与末步产出无法核对',
  quality_missing: '缺少中试质量要求', quality_mismatch: '工序、指标、方法或计量口径不一致',
  insufficient_batches: '有效批次不足两批', quality_in_range: '可比批值在指定区间内',
  quality_outside: '存在超出指定区间的批值', plan_missing: '缺少排程', plan_rejected: '排程被明确否决',
  plan_withdrawn: '排程已撤回', asset_mismatch: '排程与档案的设备编号不一致',
  tasks_matched: '工序与时隙对应完整', incomplete_assignments: '任务或时隙不完整',
  precedence_conflict: '上游产出与下游领用时序冲突', precedence_covered: '上下游时序一致',
  incomplete_precedence: '时序依据不完整', asset_overlap: '同一设备被重复占用',
  assets_available: '工序间设备时隙无重叠', incomplete_assets: '设备时隙记录不完整',
  shared_overbooked: '共享资源峰值超限', shared_covered: '共享资源容量覆盖已知预约',
  incomplete_resource_plan: '共享资源预约不完整', receipt_only: '仅有回执',
  applicability_unconfirmed: '事项适用性待核', documented_exclusion: '不适用依据覆盖指定范围',
  withdrawn_proof: '证明已撤回', plan_verified: '排程范围与请求一致',
  not_assessed: '缺少有效前提，未执行该检查'
})

const domains = {
  handoff: ['工艺工程', '核对小试输出、工序端口与目标档案的批次收支'],
  equipment: ['设备', '核对实装设备、能力区间和检验有效期'],
  schedule: ['生产调度', '核对请求时段、工序次序与资源占用'],
  quality: ['质量', '核对取样工序、分析口径和各批次区间'],
  compliance: ['合规', '核对适用依据和完整窗口内的有效结论'],
  supply: ['供应链', '核对来料来源、批号和供应范围']
}

function bridge(add, lab, input, tables, sources, latest) {
  const { request: r, pilot: { mapping } } = input
  const steps = new Map(tables.steps.map(s => [s.ref, s]))
  const route = new Map(lab.steps.map(s => [s.id, s]))
  const assignments = new Map(mapping.map(m => [m.labStep, m.id]))
  const uses = new Map(tables.uses.map(u => [u.ref, u]))
  const origin = new Map(tables.steps.map(s => [s.lot, s.ref]))
  const materials = new Map()
  const mapped = []
  const assess = (id, ok, pass, reason, refs, step = null) =>
    add('handoff', id, ok ? 'PASS' : 'UNKNOWN', ok ? pass : reason, refs, step)
  assess('version', latest, 'lab_current', 'lab_superseded', [lab.request.id])
  assess('lab', lab.handoff.status === 'COMPILED', 'lab_compiled', 'lab_pending', [lab.request.id, ...lab.handoff.pending])
  if (lab.request.asOf > r.start) add('handoff', 'chronology', 'UNKNOWN', 'lab_not_ready_at_start', [lab.request.id])
  const invalid = lab.sources.filter(s => {
    const withdrawal = sources.get(s.id + '/' + s.version)?.withdrawnOn
    return s.from > r.asOf || s.from > r.start || s.until < r.asOf || s.until < r.end ||
      (withdrawal != null && (withdrawal <= r.asOf || withdrawal <= r.end))
  })
  if (invalid.length) add('handoff', 'sources', 'UNKNOWN', 'lab_window_gap', invalid.map(s => s.id))
  requireValue(assignments.size === mapping.length, '小试工序重复映射')
  const missing = [...route.keys()].filter(k => !assignments.has(k))
  const missingSteps = tables.steps.filter(s => !mapping.some(m => m.id === s.ref))
  if (missing.length || missingSteps.length) {
    add('handoff', 'mapping', 'UNKNOWN', 'incomplete_mapping', [...missing, ...missingSteps.map(s => s.ref)])
  }
  for (const m of mapping) {
    const step = steps.get(m.id)
    const design = route.get(m.labStep)
    requireValue(step && design, '映射引用了未知工序')
    const ports = new Map(design.inputs.map(p => [p.port, p]))
    const unique = new Set()
    const ids = [m.labStep, m.id]
    let match = true
    for (const link of m.ports) {
      const p = ports.get(link.port)
      const u = uses.get(link.use)
      requireValue(p && u?.step === m.id && !unique.has(p.port), '重复端口或领用记录不属于指定工序')
      unique.add(p.port)
      ids.push(link.use, link.port)
      const upstream = origin.get(u.lot)
      if (p.material !== link.material || (p.from === null ? upstream !== undefined :
          !upstream || assignments.get(p.from) !== upstream)) match = false
      if (materials.has(u.lot) && materials.get(u.lot) !== link.material) match = false
      materials.set(u.lot, link.material)
    }
    const complete = ports.size === unique.size && unique.size === tables.uses.filter(u => u.step === m.id).length
    assess('ports.' + m.id, complete && match, 'mapping_complete',
      match ? 'incomplete_mapping' : 'material_mismatch', ids, m.id)
    mapped.push({ ...m, asset: step.asset })
  }
  const last = tables.steps.at(-1)
  const amount = massTicks(r.scale.amount, r.scale.unit)
  assess('scale', assignments.get(lab.handoff.outputStep) === last.ref && amount !== null &&
    amount === massTicks(last.amount, last.unit), 'scale_matched', 'scale_mismatch', [last.ref, last.lot], last.ref)
  return mapped
}

function checkQuality(add, lab, pilot, scope, last) {
  const q = pilot.quality
  const target = lab.target
  const refs = [lab.request.id, q?.ref, q?.step].filter(Boolean)
  const result = (status, reason, extra = []) => add('quality', 'target', status, reason, [...refs, ...extra], q?.step)
  if (!q) return result('UNKNOWN', 'quality_missing')
  if (q.scope !== scope) return result('UNKNOWN', 'scope_changed')
  if (q.step !== last.ref || target.step !== lab.handoff.outputStep ||
      !pilot.mapping.some(m => m.id === q.step && m.labStep === target.step) ||
      ['metric', 'method', 'methodVersion', 'basis', 'unit', 'analyte'].some(k => q[k] !== target[k])) {
    return result('UNKNOWN', 'quality_mismatch')
  }
  const included = lab.batches.filter(b => b.value !== null)
  const outside = included.filter(b => micros(b.value) < micros(q.min) || micros(b.value) > micros(q.max))
  if (outside.length) return result('BLOCK', 'quality_outside', outside.map(b => b.id))
  if (included.length < 2) return result('UNKNOWN', 'insufficient_batches')
  result('PASS', 'quality_in_range', included.map(b => b.id))
}

function schedule(add, tables, plan, scope) {
  const decision = !plan ? 'plan_missing' : plan.scope !== scope ? 'scope_changed' :
    plan.state === 'verified' ? 'plan_verified' : 'plan_' + plan.state
  const valid = decision === 'plan_verified'
  const refs = plan ? [plan.ref] : []
  add('schedule', 'plan', valid ? 'PASS' : decision === 'plan_rejected' ? 'BLOCK' : 'UNKNOWN', decision, refs)
  if (!valid) {
    for (const key of ['tasks', 'order', 'assets', 'shared']) add('schedule', key, 'UNKNOWN', 'not_assessed', refs)
    return
  }
  const events = tables.steps.map(s => ({ id: s.ref, inputs: tables.uses.filter(u => u.step === s.ref),
    outputs: [{ lot: s.lot }] }))
  const tasks = plan.tasks.filter(t => tables.steps.some(s => s.ref === t.event && s.asset === t.asset))
  if (tasks.length !== plan.tasks.length) {
    add('schedule', 'binding', 'UNKNOWN', 'asset_mismatch',
      [plan.ref, ...plan.tasks.filter(t => !tasks.includes(t)).flatMap(t => [t.event, t.asset])])
  }
  checkSlots(events, { ...plan, unit: 'slot', tasks }, (key, owner, action, [status, reason, detail], extra = []) => {
    const affected = detail?.events ?? (detail?.from ? [detail.from, detail.to] : tasks.map(t => t.event))
    const peak = detail?.peak !== undefined ? '。峰值 ' + detail.peak + ' / ' + detail.capacity +
      (detail.slot === null ? '' : '，时隙 ' + detail.slot) : ''
    add('schedule', key, status, reason, [plan.ref, ...affected, ...extra], null, [owner, action + peak])
  })
}

function evidence(rows, item, scope, r) {
  if (!rows.length) return ['UNKNOWN', 'missing_record']
  const scoped = rows.filter(c => c.scope === scope)
  if (!scoped.length) return ['UNKNOWN', 'scope_changed']
  const active = scoped.filter(c => c.from <= r.end && c.until >= r.start)
  if (!active.length) return ['UNKNOWN', 'outside_or_missing_window']
  if (active.some(c => c.state === 'rejected')) return ['BLOCK', 'explicit_rejection']
  if (active.length > 1) return ['UNKNOWN', 'ambiguous_records']
  const [c] = active
  if (c.state === 'withdrawn') return ['UNKNOWN', 'withdrawn_proof']
  if (c.state === 'receipt') return ['UNKNOWN', 'receipt_only']
  const excluded = c.applicability === 'not_applicable' && item === 'offsiteWaste'
  if (!excluded && c.applicability !== 'applies') return ['UNKNOWN', 'applicability_unconfirmed']
  if (c.from > r.start || c.until < r.end) return ['CONDITIONAL', 'incomplete_window']
  return ['PASS', excluded ? 'documented_exclusion' : 'scope_covered']
}

export function compilePilot(input, revision, record, gaps, engine, sources, latest) {
  const { project, request, pilot } = input
  const scope = pilotScope(input)
  requireValue(record && record.hash === pilot.lab.hash && record.report.projectId === project.id,
    '小试快照不属于当前项目或版本不匹配')
  const { report: lab } = record
  requireValue(['route', 'routeVersion', 'process', 'processVersion', 'spec'].every(k =>
    request[k] === lab.request[k]), '小试路线、工艺版本或规格不一致')
  const findings = []
  function add(domain, key, status, reason, refs, step = null, [owner, action] = domains[domain]) {
    findings.push({ id: domain + '.' + key, domain, step, status, reason, refs: [...new Set(refs)], owner, action })
  }
  const { tables } = revision.report
  for (const f of revision.report.findings) {
    const domain = ({ balance: 'handoff', impurity: 'quality' })[f.domain] ?? f.domain
    add(domain, 'dossier.' + f.id, f.status, f.reason, f.refs, f.step)
  }
  for (const [i, g] of gaps.entries()) add('handoff', 'activity.' + i, 'UNKNOWN', 'request_gap', [g.activity, g.source])
  const mapping = bridge(add, lab, input, tables, sources, latest)
  checkQuality(add, lab, pilot, scope, tables.steps.at(-1))
  schedule(add, tables, pilot.plan, scope)
  for (const { id, owner, action } of obligations) {
    const rows = pilot.compliance.filter(c => c.item === id)
    const [status, reason] = evidence(rows, id, scope, request)
    add('compliance', id, status, reason, rows.map(c => c.ref), null, [owner, action])
  }
  const summary = Object.fromEntries(Object.keys(domains).map(k =>
    [k, summarize(findings.filter(f => f.domain === k))]))
  const body = { contract: 'tsi.pilot-review/1', policy: 'synthetic-pilot-review/1', engine,
    projectId: project.id, project, request, synthetic: true, authorized: false, humanEvaluation: null, simulatedReview: null,
    status: summarize(findings), domains: summary, findings, scope,
    lab: { ...pilot.lab, digest: lab.digest, requestId: lab.request.id, site: lab.request.site, line: lab.request.line,
      outputStep: lab.handoff.outputStep, material: lab.handoff.material, comparison: lab.comparison, pending: lab.handoff.pending },
    dossier: { ...request.dossier, status: revision.status }, mapping, quality: pilot.quality,
    plan: pilot.plan, compliance: pilot.compliance }
  return { ...body, digest: fingerprint(body) }
}
