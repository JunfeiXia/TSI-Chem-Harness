// SPDX-License-Identifier: Apache-2.0
import example from './dossier-example.json' with { type: 'json' }
import { lotScopes } from '../core/multilot.mjs'

// Explicitly specified synthetic expectations for the fixed E1 topology.
// No computed findings, task scopes, diffs or change state feed these lists.
const unique = values => [...new Set(values)].sort()
const ehs = 'ehs.all'
const buy = 'procurement.all'
const tasks = (role, steps) => steps.map(n => role + '.T' + n)
const assays = (...steps) => [...tasks('research', steps), ...tasks('quality', steps)]
const qualifications = (...steps) => [...tasks('quality', steps), buy]
const records = (...steps) => [...tasks('equipment', steps), ehs]
const machines = (...steps) => [...tasks('process', steps), ...records(...steps)]
const branches = (...steps) => [...assays(...steps), ...machines(...steps), buy]
const all = branches(1, 2, 3)
const x2 = branches(2, 3)
const x3 = branches(1, 3)
const sharedB1 = [...x3, 'process.T2']
const sharedB3 = [...branches(3), 'process.T1']
const line = 'compliance.scope'
const fits = ['equipment.fit.T1', 'equipment.fit.T2', 'equipment.fit.T3']
const inspections = ['equipment.inspection.T1', 'equipment.inspection.T2', 'equipment.inspection.T3']
const [fit1, fit2, fit3] = fits
const [inspect1, inspect2, inspect3] = inspections
const [qual1, qual2, qual3] = ['supply.qualification.X1', 'supply.qualification.X2', 'supply.qualification.X3']
const [b1, b2, b3] = ['balance.allocation.B1', 'balance.allocation.B2', 'balance.allocation.B3']
const ok = recheck => ({ status: 'REVIEWABLE', blocks: [], unresolved: [], recheck: unique(recheck) })
const pending = (recheck, gaps) => ({ status: 'NEEDS_REVIEW', blocks: [], unresolved: unique(gaps), recheck: unique(recheck) })
const conflict = (recheck, blocks, gaps = []) => ({
  status: 'CONFLICT', blocks: unique(blocks), unresolved: unique([...blocks, ...gaps]), recheck: unique(recheck),
})

// Fixture construction only. Originals are retained when a new attestation
// is issued. No scope is refreshed unless the case explicitly calls for it.
const period = { from: '2026-01-01', until: '2026-12-31', state: 'verified', reviewer: 'U7' }
function row(t, ref) {
  const result = Object.values(t).flat().find(r => r.ref === ref)
  if (!result) throw new Error('Missing fixture row ' + ref)
  return result
}
const edit = (t, ref, values) => Object.assign(row(t, ref), values)

function source(t, n, values) {
  const item = row(t, 'X' + n)
  for (const u of t.uses) if (u.lot === item.lot && values.lot) u.lot = values.lot
  Object.assign(item, values)
}
function qualify(t, n, values) {
  const { ref, supplier, lot, spec } = row(t, 'X' + n)
  t.supply.push({ ref: 'Y' + n, source: ref, supplier, lot, spec, ...period, ...values })
}
function fourth(t) {
  t.sources.push({ ...row(t, 'X1'), ref: 'X4', amount: '20', supplier: 'V4', lot: 'B7', spec: 'Q4' })
}
function renew(t, capabilities, tested = [], compliance = true) {
  const scopes = lotScopes(t)
  for (const n of capabilities) {
    const { asset, ref } = row(t, 'T' + n)
    t.equipment.push({ ...row(t, 'C' + n), ref: 'W' + n, asset, scopeKey: scopes.steps[ref], reviewer: 'U7' })
  }
  for (const n of tested) {
    const { site, line } = t.scope[0]
    const { asset, ref } = row(t, 'T' + n)
    t.inspections.push({ ref: 'I' + n, step: ref, site, line, asset, ...period })
  }
  if (compliance) t.compliance.push({ ref: 'J2', scopeKey: scopes.line, ...period })
}
function transfer(t, request) {
  edit(t, 'F1', request)
  renew(t, [1, 2, 3], [1, 2, 3])
}

function supplierCases(add) {
  add(1, '第二来源更换供方、批号和规格', ok(x2), t => {
    source(t, 2, { supplier: 'V3', lot: 'B7', spec: 'Q3' })
    qualify(t, 2)
    renew(t, [2, 3])
  })
  add(2, '第三来源换批，沿用原有凭据', pending(x3, [qual3, fit1, fit3, line]), t => {
    source(t, 3, { lot: 'B8' })
  })
  add(3, '共用批次追加第二份资质意见', conflict(qualifications(1, 2, 3), [qual1]), t => {
    qualify(t, 1, { state: 'rejected' })
  })
  add(4, '第三来源调整规格并提交新凭据', ok(x3), t => {
    source(t, 3, { spec: 'Q4' })
    qualify(t, 3)
    renew(t, [1, 3])
  })
  add(5, '第二来源调整资质有效止日', pending(qualifications(2, 3), [qual2]), t => {
    edit(t, 'Z2', { until: '2026-11-02' })
  })
  add(6, '第三来源复核结果更新', conflict(x3, ['supply.source.X3'], [b3, 'impurity.N2', 'impurity.N7']), t => {
    edit(t, 'X3', { state: 'rejected' })
  })
  add(7, '共用批号改由新供方提供并补资质', pending(all, [...fits, line]), t => {
    source(t, 1, { supplier: 'V5' })
    qualify(t, 1)
  })
  add(8, '共用批次复测后分送两个接收位置', conflict(assays(1, 2, 3), ['impurity.N1', 'impurity.N3']), t => {
    edit(t, 'X1', { low: '4', high: '5' })
  })
  add(9, '第二步改用两家供方分批交付', ok(x2), t => {
    fourth(t)
    qualify(t, 4)
    edit(t, 'X2', { amount: '0.03' })
    edit(t, 'N4', { amount: '30' })
    t.uses.push({ ...row(t, 'N4'), ref: 'N8', lot: 'B7', amount: '20' })
    renew(t, [2, 3])
  })
  add(10, '第二来源改由新供应商送货并提交审核结论', conflict(x2, [qual2]), t => {
    source(t, 2, { supplier: 'V4', lot: 'B9' })
    qualify(t, 2, { state: 'rejected' })
    renew(t, [2, 3])
  })
  add(11, '第三来源两份资质在申请期交叠', pending(qualifications(1, 3), [qual3]), t => {
    qualify(t, 3, { from: '2026-11-03' })
  })
  add(12, '首批改由另一家供方以新批号供货', ok(all), t => {
    source(t, 1, { supplier: 'V6', lot: 'B10' })
    qualify(t, 1)
    renew(t, [1, 2, 3])
  })
  // A documented method mismatch breaks the handoff contract. It says
  // nothing about concentration, even though the reported numbers overlap.
  add(13, '第二来源更换检测方法并撤回资质', conflict([...assays(2, 3), buy], ['impurity.N4'], [qual2]), t => {
    edit(t, 'Z2', { state: 'withdrawn' })
    edit(t, 'X2', { method: 'M2' })
  })
  add(14, '第二来源更正整批净重', conflict(x2, [b2]), t => {
    edit(t, 'X2', { amount: '0.049' })
    renew(t, [2, 3])
  })
  add(15, '第二来源换批换规格，保留上一期间的否决', ok(x2), t => {
    source(t, 2, { lot: 'B11', spec: 'Q5' })
    qualify(t, 2)
    t.supply.push({ ...row(t, 'Y2'), ref: 'Z4', until: '2026-10-31', state: 'rejected' })
    renew(t, [2, 3])
  })
  add(16, '同一复测批次用于两处不同接收限度', conflict(assays(1, 3), ['impurity.N7']), t => {
    edit(t, 'X3', { low: '3.2', high: '3.5' })
    edit(t, 'N2', { high: '4' })
  })
  add(17, '首批与第三批合并采购渠道', ok(all), t => {
    for (const n of [1, 3]) {
      source(t, n, { supplier: 'V5' })
      qualify(t, n)
    }
    renew(t, [1, 2, 3])
  })
  add(18, '共用批次复核人记录调整', pending(all, ['supply.source.X1', b1, 'impurity.N1', 'impurity.N3']), t => {
    edit(t, 'X1', { reviewer: null })
  })
}

function equipmentCases(add) {
  add(19, '首台设备下调能力上限', conflict(records(1), [fit1]), t => edit(t, 'C1', { max: 1 }))
  add(20, '更换第二步设备并评估后续合批', ok(machines(2, 3)), t => {
    edit(t, 'T2', { asset: 'A4' })
    renew(t, [2, 3], [2])
  })
  add(21, '末步设备检验记录移交', pending(records(3), [inspect3]), t => t.inspections.pop())
  add(22, '第二台设备新增一份检验意见', conflict(records(2), [inspect2]), t => {
    t.inspections.push({ ...row(t, 'D2'), ref: 'I2', state: 'rejected' })
  })
  add(23, '首步改用备用设备，保留原设备文件', pending(machines(1, 3), [fit1, fit3, inspect1, line]), t => {
    edit(t, 'T1', { asset: 'A5' })
  })
  add(24, '末步扩大需求区间并补设备评审', ok(machines(3)), t => {
    edit(t, 'T3', { max: 5 })
    renew(t, [3])
  })
  add(25, '首台设备改按毫升登记上下边界', ok(records(1)), t => {
    edit(t, 'C1', { min: 2000, max: 4000, volumeUnit: 'mL' })
  })
  add(26, '第二台设备按新能力上限复核', pending(records(2), [fit2]), t => edit(t, 'C2', { max: 3 }))
  add(27, '合批设备换型，能力按毫升记录', conflict(machines(3), [fit3]), t => {
    edit(t, 'T3', { asset: 'A6' })
    renew(t, [3], [3])
    edit(t, 'W3', { min: 5000, max: 6500, volumeUnit: 'mL' })
  })
  add(28, '同一设备分两份文件描述不同能力区间', pending(records(2), [fit2]), t => {
    edit(t, 'C2', { max: 3 })
    t.equipment.push({ ...row(t, 'C2'), ref: 'W2', min: 3, max: 6 })
  })
  add(29, '首步与末步同步更换设备', ok(machines(1, 3)), t => {
    edit(t, 'T1', { asset: 'A4' })
    edit(t, 'T3', { asset: 'A5' })
    renew(t, [1, 3], [1, 3])
  })
  add(30, '首步能力复议与末步检验日期调整', conflict(records(1, 3), [fit1], [inspect3]), t => {
    edit(t, 'C1', { state: 'rejected' })
    edit(t, 'D3', { until: '2026-11-02' })
  })
  add(31, '第二台设备检验结论按日期交替生效', ok(records(2)), t => {
    edit(t, 'D2', { until: '2026-10-31', state: 'rejected' })
    t.inspections.push({ ...row(t, 'D2'), ref: 'I2', state: 'verified', from: '2026-11-01', until: '2026-11-03' })
  })
  add(32, '末步修改需求并另附其他设备检验', conflict(machines(3), [fit3], [inspect3]), t => {
    edit(t, 'T3', { min: 7, max: 8 })
    edit(t, 'D3', { asset: 'A8' })
    renew(t, [3])
  })
  add(33, '首步按毫升修订需求，只更新本步能力和整线依据', pending(machines(1, 3), [fit1, fit3]), t => {
    edit(t, 'T1', { min: 1600, max: 3500, volumeUnit: 'mL' })
    renew(t, [1])
    edit(t, 'W1', { min: 2, max: 4 })
  })
  add(34, '并行工序互换设备并重新核对合批范围', ok(machines(1, 2, 3)), t => {
    edit(t, 'T1', { asset: 'A2' })
    edit(t, 'T2', { asset: 'A1' })
    renew(t, [1, 2, 3], [1, 2])
  })
  add(35, '末台设备撤回能力证明并更改检验复核信息', pending(records(3), [fit3, inspect3]), t => {
    edit(t, 'C3', { state: 'withdrawn' })
    edit(t, 'D3', { reviewer: null })
  })
  add(36, '第二步更换设备，提交同范围的两份能力结论', conflict(machines(2, 3), [fit2], [inspect2]), t => {
    edit(t, 'T2', { asset: 'A7' })
    renew(t, [2, 3])
    t.equipment.push({ ...row(t, 'W2'), ref: 'C4', state: 'rejected' })
  })
}

function lineCases(add) {
  add(37, '同一场地迁至第二产线并提交整套新凭据', ok(all), t => transfer(t, { line: 'L2' }))
  add(38, '迁至第三产线，保留原产线记录', pending(all, [...fits, ...inspections, line]), t => {
    edit(t, 'F1', { line: 'L3' })
  })
  add(39, '第二产线提交新的整线评审意见', conflict(all, [line]), t => {
    transfer(t, { line: 'L2' })
    edit(t, 'J2', { state: 'rejected' })
  })
  add(40, '异地沿用相同线号，提交首末步检验', pending(all, [inspect2]), t => {
    edit(t, 'F1', { site: 'S2' })
    renew(t, [1, 2, 3], [1, 3])
  })
  add(41, '异地第四产线使用新工艺版本并缩短核查期', ok(all), t => {
    transfer(t, { site: 'S2', line: 'L4', process: 'P2', start: '2026-11-02', end: '2026-11-02' })
  })
  add(42, '第三产线两份检验更新复核状态', conflict(all, [inspect2], [inspect3]), t => {
    transfer(t, { line: 'L3' })
    edit(t, 'I2', { state: 'rejected' })
    edit(t, 'I3', { state: 'withdrawn' })
  })
  add(43, '原线修订工艺版本，补充并行工序依据', pending(all, [fit3, line]), t => {
    edit(t, 'F1', { process: 'P2' })
    renew(t, [1, 2], [], false)
  })
  add(44, '第四产线末步重审并调整整线凭据起日', conflict(all, [fit3], [line]), t => {
    transfer(t, { line: 'L4' })
    edit(t, 'W3', { state: 'rejected' })
    edit(t, 'J2', { from: '2026-11-02' })
  })
  add(45, '迁往第三场地，原场地保留否决记录', ok(all), t => {
    edit(t, 'J1', { state: 'rejected' })
    transfer(t, { site: 'S3' })
  })
  add(46, '原线调整核查起日与合规凭据生效日', ok(all), t => {
    edit(t, 'F1', { start: '2026-11-02' })
    edit(t, 'J1', { from: '2026-11-02' })
  })
  add(47, '第二产线并行工序分别提交能力意见', conflict(all, [fit1, fit2]), t => {
    transfer(t, { line: 'L2' })
    edit(t, 'W1', { state: 'rejected' })
    edit(t, 'W2', { state: 'rejected' })
  })
  add(48, '第五产线同一时段有两份整线凭据', pending(all, [line]), t => {
    transfer(t, { line: 'L5' })
    t.compliance.push({ ...row(t, 'J2'), ref: 'J3', reviewer: 'U8' })
  })
  add(49, '异地换线后复议首步检验与整线申请', conflict(all, [inspect1, line]), t => {
    transfer(t, { site: 'S3', line: 'L2' })
    t.inspections.push({ ...row(t, 'I1'), ref: 'I4', state: 'rejected' })
    edit(t, 'J2', { state: 'rejected' })
  })
  add(50, '第三产线跨年核查，只延长整线凭据', pending(all, [qual1, qual2, qual3, ...inspections]), t => {
    transfer(t, { line: 'L3', start: '2026-12-31', end: '2027-01-02' })
    edit(t, 'J2', { until: '2027-01-02' })
  })
  add(51, '第六产线跨年核查，整体调整证明有效期', ok(all), t => {
    transfer(t, { line: 'L6', start: '2026-12-30', end: '2027-01-01' })
    for (const ref of ['Z1', 'Z2', 'Z3', 'I1', 'I2', 'I3', 'J2']) edit(t, ref, { until: '2027-01-01' })
  })
  add(52, '异地换工艺，整线记录与第二步未列范围', pending(all, [line, fit2]), t => {
    transfer(t, { site: 'S4', process: 'P6' })
    edit(t, 'J2', { scopeKey: null })
    edit(t, 'W2', { scopeKey: null })
  })
  add(53, '第四产线保留同范围上一期间否决', ok(all), t => {
    transfer(t, { line: 'L4' })
    t.compliance.push({ ...row(t, 'J2'), ref: 'J3', state: 'rejected', until: '2026-10-31' })
  })
  add(54, '换线并切换工艺版本，三步分别补交依据', conflict(all, [inspect1, fit3], [inspect2]), t => {
    transfer(t, { line: 'L2', process: 'P3' })
    edit(t, 'I1', { state: 'rejected' })
    edit(t, 'I2', { until: '2026-11-01' })
    edit(t, 'W3', { state: 'rejected' })
  })
}

function compoundCases(add) {
  add(55, '首步同步调增共用批次领用与余料', conflict(sharedB1, [b1], [fit1, fit3, line]), t => {
    edit(t, 'N1', { amount: '61' })
    edit(t, 'T1', { residue: '6' })
  })
  add(56, '并行工序调整首批分配和余料去向', ok(all), t => {
    edit(t, 'N1', { amount: '55' })
    edit(t, 'N3', { amount: '45' })
    edit(t, 'T1', { residue: '0' })
    edit(t, 'T2', { residue: '10' })
    renew(t, [1, 2, 3])
  })
  add(57, '第二来源换规格并更换末台设备', pending(x2, [qual2, inspect3]), t => {
    source(t, 2, { spec: 'Q6' })
    edit(t, 'T3', { asset: 'A8' })
    renew(t, [2, 3])
  })
  add(58, '新供方复议与末步能力复测同期提交', conflict(x2, [qual2, fit3], [line]), t => {
    source(t, 2, { supplier: 'V4', spec: 'Q7' })
    qualify(t, 2, { state: 'rejected' })
    renew(t, [2, 3], [], false)
    edit(t, 'W3', { min: 5, max: 8 })
  })
  add(59, '第三来源换商换批，首步启用备用设备', ok(x3), t => {
    source(t, 3, { supplier: 'V7', lot: 'B12' })
    qualify(t, 3)
    edit(t, 'T1', { asset: 'A7' })
    renew(t, [1, 3], [1])
  })
  add(60, '末步调低第三批领用和余料并更新检验状态', pending(sharedB3, [b3, inspect3]), t => {
    edit(t, 'N7', { amount: '19' })
    edit(t, 'T3', { residue: '4' })
    edit(t, 'D3', { state: 'pending' })
    renew(t, [3])
  })
  add(61, '末步调整第三批领用并收窄中间批接收限度',
    conflict([...sharedB3, ...assays(1)], [b3, 'impurity.N5']), t => {
      edit(t, 'N7', { amount: '21' })
      edit(t, 'T3', { residue: '6' })
      edit(t, 'N5', { high: '0.5' })
      renew(t, [3])
    })
  add(62, '首批更换供应商并换线，补交首末步凭据', pending(all, [qual1, fit2, inspect2]), t => {
    source(t, 1, { supplier: 'V8' })
    edit(t, 'F1', { line: 'L2' })
    renew(t, [1, 3], [1, 3])
  })
  add(63, '第四产线引入两家新供应商及第二步新设备', ok(all), t => {
    source(t, 2, { supplier: 'V6', lot: 'B8' })
    source(t, 3, { supplier: 'V7', lot: 'B9' })
    qualify(t, 2)
    qualify(t, 3)
    edit(t, 'T2', { asset: 'A9' })
    transfer(t, { line: 'L4' })
  })
  add(64, '第二来源补入库存并撤回检验记录', pending(x2, [b2, inspect2, line]), t => {
    edit(t, 'X2', { amount: '0.055' })
    edit(t, 'D2', { state: 'withdrawn' })
    renew(t, [2, 3], [], false)
  })
  add(65, '并行工序重新核定两批产出与合批领用', ok([...assays(1, 2, 3), ...machines(1, 2, 3)]), t => {
    edit(t, 'T1', { amount: '64', residue: '6' })
    edit(t, 'T2', { amount: '86', residue: '4' })
    edit(t, 'N5', { amount: '64' })
    edit(t, 'N6', { amount: '86' })
    renew(t, [1, 2, 3])
  })
  add(66, '首步总量不变，两个共享批次反向调整', conflict(sharedB1, [b1], [b3]), t => {
    edit(t, 'N1', { amount: '61' })
    edit(t, 'N2', { amount: '9' })
    renew(t, [1, 3])
  })
  add(67, '末步部分接收中间批，首步撤销检验',
    pending([...assays(1, 3), ...machines(1, 3)], ['balance.allocation.B4', inspect1]), t => {
      edit(t, 'N5', { amount: '64' })
      edit(t, 'T3', { residue: '4' })
      edit(t, 'D1', { state: 'withdrawn' })
      renew(t, [3])
    })
  add(68, '第二来源换批，同时修订首步设备需求', ok([...x2, ...machines(1, 3)]), t => {
    source(t, 2, { lot: 'B12' })
    qualify(t, 2)
    edit(t, 'T1', { min: 3, max: 5 })
    renew(t, [1, 2, 3])
  })
  add(69, '异地换商后复核第三批来料及合批设备',
    conflict(all, ['supply.source.X3', inspect3], [b3, 'impurity.N2', 'impurity.N7']), t => {
      source(t, 3, { supplier: 'V9', state: 'rejected' })
      qualify(t, 3)
      transfer(t, { site: 'S3', line: 'L7' })
      edit(t, 'I3', { state: 'rejected' })
    })
  add(70, '首批分拆采购，第二步另领第四来源补足', ok(all), t => {
    fourth(t)
    qualify(t, 4)
    edit(t, 'X1', { amount: '80' })
    edit(t, 'N3', { amount: '20' })
    t.uses.push({ ...row(t, 'N3'), ref: 'N8', lot: 'B7' })
    renew(t, [1, 2, 3])
  })
  add(71, '第二步改报领用，末步调整接收限度且资质到期',
    conflict(x2, ['balance.step.T2', 'impurity.N6'], [qual2, b2]), t => {
      edit(t, 'N4', { amount: '49' })
      edit(t, 'N6', { high: '0.6' })
      edit(t, 'Z2', { until: '2026-10-31' })
      renew(t, [2, 3])
    })
  add(72, '新增未领用的第四来源及另一份末步检验',
    pending([...records(3), buy], ['balance.allocation.B7', 'supply.qualification.X4', line, inspect3]), t => {
      fourth(t)
      t.inspections.push({ ...row(t, 'D3'), ref: 'I4', reviewer: 'U8' })
    })
}

export function challengeCases() {
  const result = []
  for (const [group, build] of Object.entries({
    supplier: supplierCases, equipment: equipmentCases, line: lineCases, compound: compoundCases,
  })) {
    build((number, title, expected, revise) => {
      const before = structuredClone(example)
      const after = structuredClone(example)
      revise(after.tables)
      const id = 'K' + String(number).padStart(3, '0')
      const split = (number - 1) % 18 < 12 ? 'dev' : 'holdout'
      result.push({ id, group, split, title, before, after, expected })
    })
  }
  return result
}
