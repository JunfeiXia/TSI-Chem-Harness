// SPDX-License-Identifier: Apache-2.0
import { demoInput } from './dossier.mjs'
import { reviewDossier } from './intake.mjs'
import { buildRevision } from './core/revision-model.mjs'
import { exampleTimeline } from './core/project-chain.mjs'

const stamp = day => '2026-10-' + day + 'T09:00:00.000Z'
const ref = ({ dossierId: id, version, hash }) => ({ id, version, hash })

// For the new line we intentionally retain the old dossier evidence. A new
// source in the third snapshot does not by itself renew those attestations.
export function projectExample() {
  const file = demoInput('R1')
  const first = buildRevision(reviewDossier(file), null, stamp(21))
  file.tables.scope[0].line = 'L2'
  const second = buildRevision(reviewDossier(file), first, stamp(24))
  const project = { id: 'PJ1', name: '澄明材料验证', owner: 'O1', product: 'M1', purpose: '比较两条中试候选线', state: 'active' }
  const scope = { id: 'RQ1', stage: 'pilot', operator: 'O1', contractor: null, asOf: '2026-10-22',
    spec: 'Q1', scale: { amount: '10', unit: 'kg' }, route: 'R1', routeVersion: 1, process: 'P1',
    processVersion: 1, site: 'S1', line: 'L1', start: '2026-11-01', end: '2026-11-03', dossier: ref(first) }
  const paper = { id: 'SR1', version: 1, kind: 'literature', locator: '虚构资料一 · 表二',
    content: '相同测量口径下可比较两组样品。', uses: ['design'], from: '2026-01-01', until: '2026-12-31', withdrawnOn: null }
  const test = { ...paper, id: 'SR2', kind: 'experiment', locator: '试验记录 · 第三批',
    content: '第三批重复检测未得到一致读数。', uses: ['results'] }
  const proof = { ...paper, id: 'SR3', kind: 'equipment', locator: '候选线清单 · 附件二',
    content: '第二条候选线的设备清单待核。', uses: ['plan'] }
  const design = { id: 'AC1', phase: 'design', on: '2026-10-20', step: null, batch: null,
    outcome: 'hypothesis', note: '假设候选路线可沿用现有比对方法', sources: ['SR1'] }
  const failed = { id: 'AC2', phase: 'results', on: '2026-10-21', step: 'T2', batch: 'LB3',
    outcome: 'failed', note: '复测不一致，保留失败批次', sources: ['SR2'] }
  const plan = { id: 'AC3', phase: 'plan', on: '2026-10-24', step: 'T2', batch: null,
    outcome: 'planned', note: '核对第二条线的设备范围', sources: ['SR3'] }
  const initial = { contract: 'tsi.project/1', synthetic: true, project, request: scope,
    sources: [paper, test], activities: [design, failed] }
  const moved = { ...initial, request: { ...scope, id: 'RQ2', asOf: '2026-10-25', line: 'L2', dossier: ref(second) },
    sources: [{ ...proof, withdrawnOn: '2026-10-25' }, test],
    activities: [plan, { ...failed, id: 'AC4', on: '2026-10-25', note: '换线复核仍须保留第三批失败事实' }] }
  const added = { ...moved, request: { ...moved.request, asOf: '2026-10-28' },
    sources: [...moved.sources, { ...proof, id: 'SR4', locator: '候选线清单 · 附件三', content: '补交了新的设备清单，检验记录仍待核。' }],
    activities: [...moved.activities, { ...plan, id: 'AC5', on: '2026-10-28', note: '用新清单补核，旧依据保持撤回', sources: ['SR4'] }] }
  return exampleTimeline([
    { input: initial, revision: first, recordedAt: stamp(22) },
    { input: moved, revision: second, recordedAt: stamp(25) },
    { input: added, revision: second, recordedAt: stamp(28) }
  ])
}

export function projectDemo() {
  return projectExample().view
}
