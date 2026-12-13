// SPDX-License-Identifier: Apache-2.0
import { demoInput } from './dossier.mjs'
import { reviewDossier } from './intake.mjs'
import { labExample } from './lab.mjs'
import { obligations } from './core/compliance.mjs'
import { buildRevision } from './core/revision-model.mjs'
import { normalizeProject } from './core/project-model.mjs'
import { exampleTimeline } from './core/project-chain.mjs'
import { pilotScope } from './core/pilot-model.mjs'

export const pilotCaseIds = Object.freeze(['PIL1', 'PIL2', 'PIL3'])
const stamp = day => '2026-11-' + day + 'T09:00:00.000Z'

export function pilotScopeKey(value) {
  const input = normalizeProject(value)
  if (!input.pilot) throw new TypeError('需要中试联审请求')
  return pilotScope(input)
}

function experiment() {
  const input = labExample('LAB2')
  input.project = { ...input.project, id: 'PJ4', name: '清川中试候选线', purpose: '核对三套候选配置的交接条件' }
  const step = (id, operation, output, inputs) => ({ id, operation, output,
    inputs: inputs.map(([material, from = null], i) => ({ port: 'I' + (i + 1), material, from })) })
  input.lab.steps = [
    step('S1', 'reaction', 'M4', [['M1'], ['M3']]),
    step('S2', 'isolation', 'M6', [['M1'], ['M2']]),
    step('S3', 'blending', 'M5', [['M4', 'S1'], ['M6', 'S2'], ['M3']])
  ]
  input.lab.target.step = 'S3'
  for (const s of input.lab.samples) s.step = 'S3'
  return input
}

// Only these fixed public examples supply synthetic scoped records.
// Normal project ingestion never renews an old proof for a new line.
function dossier(index, parent) {
  const file = demoInput('R1')
  const t = file.tables
  const scope = t.scope[0]
  Object.assign(scope, { site: index === 3 ? 'S2' : 'S1', line: 'L' + index,
    start: '2026-12-01', end: '2026-12-03', process: 'P2' })
  const scopes = reviewDossier(file).scopes
  for (const row of t.equipment) row.scopeKey = scopes.steps[row.step]
  for (const row of t.inspections) Object.assign(row, { site: scope.site, line: scope.line })
  t.compliance[0].scopeKey = scopes.line
  if (index === 2) t.inspections[1].state = 'withdrawn'
  if (index === 3) Object.assign(t.equipment[1], { min: 5, max: 7 })
  return buildRevision(reviewDossier(file), parent, stamp(18 + index))
}

function candidate(first, revision, i) {
  const { project, request: origin, lab } = first.input
  const { site, line, start, end } = revision.report.tables.scope[0]
  const request = { ...origin, id: 'RQ' + (10 + i), stage: 'pilot', site, line, start, end,
    asOf: '2026-11-' + (19 + i), scale: { amount: '165', unit: 'g' },
    dossier: { id: revision.dossierId, version: revision.version, hash: revision.hash } }
  const ref = { version: first.version, hash: first.hash }
  const scope = pilotScope({ project, request, pilot: { lab: ref } })
  let use = 0
  const mapping = lab.steps.map((s, j) => ({ id: 'T' + (j + 1), labStep: s.id,
    ports: s.inputs.map(({ port, material }) => ({ use: 'N' + (++use), port, material })) }))
  const quality = { ref: 'QS1', scope, ...lab.target, step: 'T3', min: i === 3 ? '81' : '80', max: '83' }
  const plan = { ref: 'PL1', scope, state: 'verified', slots: 6, capacity: 4,
    tasks: ['T1', 'T2', 'T3'].map((event, j) => ({ event, asset: 'A' + (j + 1), start: j === 2 ? 4 : 1,
      end: j === 2 ? 6 : 3, load: 2 })),
    reservations: [{ ref: 'RS1', start: i === 3 ? 3 : 4, end: 5, load: 1 }] }
  const compliance = obligations.map(({ id: item }, j) => ({ ref: 'CP' + (j + 1), scope, item,
    applicability: 'applies', state: 'verified', from: '2026-01-01', until: '2026-12-31' }))
  if (i === 2) compliance.find(c => c.item === 'installation').state = 'receipt'
  if (i === 3) compliance.find(c => c.item === 'risk').state = 'rejected'
  return { contract: 'tsi.project/3', synthetic: true, project, request, sources: [], activities: [],
    pilot: { lab: ref, mapping, quality, plan, compliance } }
}

export function pilotExample() {
  const base = { input: experiment(), revision: null, recordedAt: stamp(18) }
  const first = exampleTimeline([base]).records[0]
  const entries = [base]
  for (let i = 1; i <= 3; ++i) {
    const revision = dossier(i, entries.at(-1).revision)
    entries.push({ input: candidate(first, revision, i), revision, recordedAt: stamp(19 + i) })
  }
  return exampleTimeline(entries)
}

export function pilotDemo(caseId = 'PIL1') {
  if (!pilotCaseIds.includes(caseId)) throw new RangeError('未知中试案例')
  const { pilotReview, version, hash } = pilotExample().records[pilotCaseIds.indexOf(caseId) + 1]
  return { ...pilotReview, snapshot: { version, hash } }
}

export function pilotBrief(caseId) {
  if (!pilotCaseIds.includes(caseId)) throw new RangeError('未知中试案例')
  const { projectId, request, status, domains, lab, dossier, digest, findings } = pilotDemo(caseId)
  return { contract: 'tsi.pilot-brief/1', caseId, projectId, requestId: request.id, site: request.site, line: request.line,
    synthetic: true, authorized: false, humanEvaluation: null, simulatedReview: null, status, domains,
    labVersion: lab.version, dossierVersion: dossier.version, digest,
    unresolved: findings.filter(f => f.status !== 'PASS').map(({ id, domain, status, reason, refs }) =>
      ({ id, domain, status, reason, refs })) }
}
