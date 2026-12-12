// SPDX-License-Identifier: Apache-2.0
import { lineageFixture } from './lineage.mjs'

// Authored, dimensionless burdens for exercising the trade-off UI. Neither
// molecular attributes nor the P2/P3 exercise imply these numerical values.
const burdens = {
  BA: { A: [24, 54, 28], B: [46, 20, 48], C: [15, 16, 18] },
  EB: { A: [35, 56, 24], B: [29, 25, 58], C: [17, 18, 14] },
  MS: { A: [27, 45, 56], B: [45, 28, 20], C: [23, 14, 18] },
  PA: { A: [28, 52, 33], B: [49, 23, 35], C: [16, 18, 20] }
}

// Keep the anonymous three-operation exercise separate from the one-step
// structure hypothesis. Changing scope must never rewrite an old attestation.
export function routeFixture(targetId, routeId, site) {
  if (!Object.hasOwn(burdens, targetId) || !Object.hasOwn(burdens[targetId], routeId) ||
      !['original', 'transfer'].includes(site)) throw new RangeError('Unknown route exercise')
  const [cost, cycle, waste] = burdens[targetId][routeId]
  const bundle = lineageFixture(site === 'transfer' ? 'transfer' : 'baseline')
  const { pilot, plan, events } = bundle
  pilot.id = `DEMO-${targetId}-${routeId}`
  if (routeId === 'B') plan.reservations[0].load = 3
  if (routeId === 'C') {
    const records = pilot.compliance.evidence
    if (targetId === 'BA') {
      const approval = records.find(r => r.item === 'installation')
      records.push({ ...approval, ref: 'demo/denial/installation', state: 'rejected' })
    }
    if (targetId === 'EB') records.find(r => r.item === 'risk').kind = 'receipt'
    if (targetId === 'MS') pilot.equipment.assignments[1].capability.bounds = [1, 3]
    if (targetId === 'PA') events.find(e => e.kind === 'recover').review.state = 'pending'
  }
  return { bundle, metrics: { cost, cycle, waste } }
}

// Each sourceRef is an original P2/P3 record locator inside this exercise.
// Public card refs also contain the target and route so unrelated evidence
// cannot be silently mixed when the workbench switches candidates.
export function routeEvidence(target, route, bundle, metrics) {
  const { pilot, sources, events, plan } = bundle
  const { lab, steps, bridges, equipment, compliance } = pilot
  const { route: line, assignments, shared } = equipment
  const cards = []
  function add(kind, title, source, summary, version, records = []) {
    const id = `${target.id}-${route.id}-${kind}`
    cards.push({ id, kind, title, source, summary, version, ref: 'demo/routes/' + id,
      synthetic: true, sourceRefs: records.map(r => r.ref) })
  }
  add('structure', '单步结构假设', '本地候选库',
    `${target.name} · ${target.formula} · ${target.inchiKey}。候选前体为${route.precursors.map(p => p.name).join('、')}。结构匹配不能证明路线可行性。`,
    'structures/1')
  add('experiment', '小试批次与样品', 'P2 虚构小试记录',
    lab.runs.map(r => `${r.step} · ${r.lot} · ${r.sample}`).join(' ／ '), lab.revision, lab.runs)
  add('process', '工艺交接记录', 'P2 虚构交接评估',
    `独立演练 ${lab.process}，${steps.map(s => s.id).join(' → ')}。评估范围 ${bridges[0].scope.configuration}，本次复核 ${pilot.target.configuration}。不代表该酯的实际工艺。`,
    pilot.policy, bridges)
  const { mass, area } = lab.runs[0].output
  add('quality', '质量口径与接收规格', 'P2 虚构质检记录',
    `分别核对组分质量（${mass.method}）和色谱面积（${area.method}）。中试接收规格单独复核。`,
    lab.revision, steps.filter(s => s.specRef).map(s => ({ ref: s.specRef })))
  add('equipment', '设备与检验记录', 'P2 虚构设备档案',
    `${line.assets.join(' → ')}。档案路径 ${line.scope.path}，本次复核 ${pilot.target.path}。按工序核对适配与检验覆盖。`,
    line.scope.configuration, [line, ...assignments.flatMap(r => [r.required, r.capability, r.inspection]), shared, ...shared.bookings])
  const documents = [...compliance.applicability, ...compliance.evidence]
  const flags = []
  if (documents.some(r => r.state === 'rejected')) flags.push('原配置的装置结论同时有认可与否决记录。')
  if (documents.some(r => r.kind === 'receipt')) flags.push('原配置的风险材料仅有回执。')
  add('compliance', '范围与结论记录', 'P2 虚构合规档案',
    `核对主体、装置、风险、排口与废物去向。档案排口 ${line.scope.outlet}，本次复核 ${pilot.target.outlet}。${flags.join('')}`,
    compliance.applicability[0].policy, documents)
  add('material', '物料批次与回收复核', 'P3 虚构物料台账',
    events.map(e => `${e.id} · ${e.inputs.map(x => x.lot).join('+')} → ${e.outputs.map(x => x.lot).join('+')}`).join(' ／ '),
    bundle.policy, [...sources, ...events].map(row => row.review))
  add('planning', '排程与共享资源', 'P3 虚构排程',
    `复核 ${plan.tasks.length} 项任务的依赖关系、资产占用及共享资源。外部预占 ${plan.reservations[0].load} 个虚构单位，共享容量 ${plan.capacity}。`,
    plan.scope.schedule, [plan, ...plan.reservations])
  add('assessment', '比较指标假设', 'P4 虚构指标表',
    `成本 ${metrics.cost}，周期 ${metrics.cycle}，废物 ${metrics.waste}。均为人工设置的无量纲指数，越低越好，无实测或报价依据。`,
    'burdens/1')
  return cards
}
