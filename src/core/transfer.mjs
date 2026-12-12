// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { compareHandoff } from './handoff.mjs'
import { day, token } from './review.mjs'

export const scaleupContract = 'tsi.scaleup/1'
export const scaleupPolicy = 'synthetic-pilot/1'
export const edges = Object.freeze([
  Object.freeze({ from: 'S1', to: 'S2' }), Object.freeze({ from: 'S2', to: 'S3' })
])
export const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function pilotFingerprint(producing, receiving, projected) {
  return fingerprint([producing.id, producing.lot, projected, receiving.id,
    receiving.lot, receiving.specRef, receiving.accept])
}

const dimensions = ['operator', 'site', 'jurisdiction', 'activity', 'process', 'inventory',
  'envelope', 'scale', 'configuration', 'path', 'outlet', 'schedule']
const metrics = { mass: 'component_mass', area: 'area' }
const good = { status: 'PASS', reason: 'verified' }
const unknown = reason => ({ status: 'UNKNOWN', reason })
const block = reason => ({ status: 'BLOCK', reason })

export function checkSnapshot(bundle) {
  const { lab, target, steps, bridges } = bundle ?? {}
  if (bundle?.contract !== scaleupContract || bundle.policy !== scaleupPolicy ||
      !token(bundle.id) || bundle.synthetic !== true || target?.activity !== 'pilot') {
    throw new TypeError('Expected a synthetic tsi.scaleup/1 dossier')
  }
  if (!day(target.start) || !day(target.end) || target.start > target.end) {
    throw new RangeError('Invalid pilot window')
  }
  const sequence = ['reaction', 'isolation', 'finishing']
  if (!Array.isArray(steps) || steps.length !== 3 ||
      sequence.some((operation, i) => steps[i]?.id !== 'S' + (i + 1) || steps[i].operation !== operation) ||
      !Array.isArray(lab?.runs) || !Array.isArray(bridges) ||
      lab.runs.some(r => !steps.some(s => s.id === r?.step)) ||
      bridges.some(b => !edges.some(e => b?.from === e.from && b.to === e.to))) {
    throw new TypeError('Expected the three-step demonstration route and forward links only')
  }
}

function runCheck(run, lab, target) {
  if (![lab.study, lab.revision, lab.process, target.process,
    run.lot, run.sample, run.ref, run.reviewer].every(token)) return unknown('incomplete_lab_record')
  if (run.withdrawn !== false) return unknown('withdrawal_unresolved')
  if (run.state === 'rejected') return block('lab_rejected')
  if (run.state !== 'verified') return unknown('lab_not_verified')
  if (lab.process !== target.process) return unknown('process_changed')
  return good
}

function bridgeCheck(record, lab, target, runs, pair) {
  if (record.withdrawn !== false) return unknown('withdrawal_unresolved')
  if (record.policy !== scaleupPolicy || !token(record.ref) || !token(record.reviewer) ||
      !day(record.fromDate) || !day(record.until) || record.fromDate > record.until) {
    return unknown('unverified_assessment')
  }
  if (dimensions.some(k => !token(target[k]) || record.scope?.[k] !== target[k]) ||
      Object.entries(record.scope).some(([k, v]) => !Object.hasOwn(target, k) || target[k] !== v)) {
    return unknown('scope_changed')
  }
  if (!runs.every(Boolean) || !token(lab.study) || !token(lab.revision) ||
      record.study !== lab.study || record.revision !== lab.revision ||
      record.sourceDigest !== fingerprint(runs)) return unknown('lab_snapshot_changed')
  if (record.until < target.start || record.fromDate > target.end) return unknown('outside_window')
  if (record.state === 'rejected') return block('assessment_rejected')
  if (record.state !== 'verified') return unknown('assessment_not_verified')
  if (record.pilotDigest !== pilotFingerprint(...pair, record.projected)) {
    return unknown('pilot_snapshot_changed')
  }
  if (record.fromDate > target.start || record.until < target.end) {
    return { status: 'CONDITIONAL', reason: 'incomplete_window' }
  }
  return good
}

// The laboratory observed and proposed pilot intervals have different lot IDs
// and scales. Compare each pair to its own receiving specification.
function compareMetric(key, output, required, lot, evidence, labPort) {
  if (!output || !required || !token(lot)) return unknown('missing_port')
  for (const port of [output, required]) {
    if (![port.batch, port.method, port.quantity].every(token)) return unknown('unidentified_measurement')
    if (port.batch !== lot) return block('different_batch')
    if (port.quantity !== metrics[key]) return block('different_quantity')
    if (port.evidence !== evidence) return unknown('evidence_not_established')
  }
  const result = compareHandoff(output, required)
  if (result.status === 'BLOCK') return result
  // The general interval checker accepts zero. A physical transfer additionally
  // requires a positive amount, even when the receiving range begins at zero.
  if (key === 'mass' && result.status !== 'UNKNOWN') {
    if (Number(output.bounds[1]) === 0) return block('no_transferable_mass')
    if (Number(output.bounds[0]) === 0) return { status: 'CONDITIONAL', reason: 'mass_may_be_zero' }
  }
  if (evidence === 'calculated') {
    if (!labPort) return unknown('missing_lab_basis')
    for (const field of ['material', 'phase', 'quantity', 'basis', 'method']) {
      if (!token(labPort[field]) || !token(output[field])) return unknown('missing_lab_basis')
      if (output[field] !== labPort[field]) return block('changed_' + field)
    }
  }
  return result
}

function jointIdentity(ports) {
  if (!ports?.mass || !ports?.area) return unknown('missing_joint_measurements')
  if (Object.keys(ports).some(k => !Object.hasOwn(metrics, k))) return unknown('unsupported_measurement')
  for (const field of ['material', 'phase', 'batch']) {
    if (![ports.mass[field], ports.area[field]].every(token)) return unknown('incomplete_identity')
    if (ports.mass[field] !== ports.area[field]) return block('mixed_' + field)
  }
  return good
}

export function assessTransfers({ lab, target, steps, bridges }) {
  const findings = []
  function add(id, result, refs, action, details) {
    findings.push({ id, ...result, owner: id.startsWith('lab.') ? '研发与质量' : '工艺工程',
      refs: [...new Set(refs.filter(token))], action, ...(details && { details }) })
  }
  const runs = steps.map(step => {
    const candidates = lab.runs.filter(r => r.step === step.id)
    const veto = candidates.find(r => runCheck(r, lab, target).status === 'BLOCK')
    const one = candidates.length === 1 ? candidates[0] : null
    const result = veto ? block('lab_rejected') : one ? runCheck(one, lab, target)
      : unknown(candidates.length ? 'ambiguous_lab_run' : 'missing_lab_run')
    add('lab.' + step.id, result, candidates.map(r => r.ref), '补核小试原始批记录、样品与工艺版本')
    return one
  })
  const lots = [...steps, ...runs].map(x => x?.lot)
  const hasDuplicate = values => new Set(values.filter(token)).size !== values.filter(token).length
  const unique = hasDuplicate(lots) || hasDuplicate(runs.map(x => x?.sample)) ||
    hasDuplicate(runs.map(x => x?.ref))
  add('lineage', unique ? block('reused_lot_sample_or_record')
    : lots.every(token) ? good : unknown('lineage_missing'), runs.map(r => r?.ref),
    '追查每步小试批次、样品、原件和拟用中试批次的唯一关联')

  for (const [i, edge] of edges.entries()) {
    const pair = [runs[i], runs[i + 1]]
    const label = edge.from + '-' + edge.to
    const records = bridges.filter(b => b.from === edge.from && b.to === edge.to)
    const record = records.length === 1 ? records[0] : null
    const checks = records.map(b => bridgeCheck(b, lab, target, pair, steps.slice(i, i + 2)))
    const result = checks.find(x => x.status === 'BLOCK') ?? (record ? checks[0]
      : unknown(records.length ? 'ambiguous_assessment' : 'missing_assessment'))
    const sources = pair.map(r => r?.ref)
    const assessmentRefs = [...sources, ...records.map(r => r.ref)]
    add('bridge.' + label, result, assessmentRefs,
      '补核该交接的小试版本、目标规模、配置、路径和窗口对应的放大评估')
    const receiving = steps[i + 1]
    const spec = receiving.specRef
    const labOutput = pair[0]?.output

    for (const [stage, out, need, lot, evidence, refs] of [
      ['lab', labOutput, pair[1]?.accept, pair[0]?.lot, 'measured', sources],
      ['pilot', record?.projected, receiving.accept, steps[i].lot, 'calculated', [...assessmentRefs, spec]]
    ]) {
      const prefix = stage + '.' + label
      // Do not treat an estimate for an old line as evidence for a new one.
      if (stage === 'pilot' && (!record || result.status === 'BLOCK' ||
          (result.status === 'UNKNOWN' && result.reason !== 'pilot_snapshot_changed'))) continue
      const joint = [jointIdentity(out), jointIdentity(need)]
      const identity = joint.find(x => x.status === 'BLOCK') ??
        joint.find(x => x.status !== 'PASS') ?? good
      add(prefix + '.identity', stage === 'pilot' && !token(spec) && identity.status !== 'BLOCK'
        ? unknown('missing_specification') : identity, refs, '核对同批物料、相态和接收规格引用')
      for (const key of Object.keys(metrics)) {
        const value = out?.[key]
        const requirement = need?.[key]
        const checked = compareMetric(key, value, requirement, lot, evidence, labOutput?.[key])
        add(prefix + '.' + key, checked, refs, key === 'mass'
          ? '核对组分质量的区间、单位、批号与计量基准'
          : '核对同批分析方法、面积口径及接收区间，保留原始测量',
        { output: value ?? null, required: requirement ?? null })
      }
    }
  }
  return findings
}
