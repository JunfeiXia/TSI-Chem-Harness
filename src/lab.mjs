// SPDX-License-Identifier: Apache-2.0
import pkg from '../package.json' with { type: 'json' }
import example from '../templates/lab.json' with { type: 'json' }
import { normalizeProject, projectGaps } from './core/project-model.mjs'
import { compileLab } from './core/lab-review.mjs'

export const labCaseIds = Object.freeze(['LAB1', 'LAB2', 'LAB3'])

export function reviewLab(value) {
  const input = normalizeProject(value)
  if (!input.lab) throw new TypeError('需要包含小试记录的项目')
  return { ...compileLab(input, projectGaps(input, null), pkg.version), snapshot: null }
}

// Two alternative public requests use independent identifiers. The exported
// LAB1 template remains an ordinary, editable project input.
export function labExample(caseId) {
  if (!labCaseIds.includes(caseId)) throw new RangeError('未知小试示例')
  const input = structuredClone(example)
  if (caseId === 'LAB1') return input
  const index = labCaseIds.indexOf(caseId) + 1
  const short = index === 3
  Object.assign(input.request, { id: 'RQ' + index, route: 'R' + index, process: 'P' + index })
  const port = (material, from = null) => [{ port: 'I1', material, from }]
  const criteria = { metric: short ? 'impurity' : 'yield', method: 'M' + index, methodVersion: 1,
    basis: short ? 'mass' : 'molar', unit: short ? 'ppm' : '%' }
  const steps = [{ id: 'T1', operation: 'reaction', output: 'M6', inputs: port('M1') },
    { id: 'T2', operation: short ? 'purification' : 'finishing', output: 'M5', inputs: port('M6', 'T1') }]
  const lab = { steps, target: { step: 'T2', ...criteria }, batches: [], samples: [], measurements: [] }
  input.lab = lab
  input.sources = []
  input.activities = []
  const values = short ? ['21', '25', null] : ['81.2', '82.4', '80.3']
  for (const [i, value] of values.entries()) {
    const n = index * 10 + i
    const id = 'LB' + n, activity = 'AC' + n, source = 'SR' + n, sample = 'S' + n
    const on = '2026-11-' + (10 + i)
    const withdrawn = short && i === 1
    const note = !value ? '样品尚无确定读数' : withdrawn ? '本批依据已撤回' : '独立试验批次'
    input.sources.push({ ...structuredClone(example.sources[1]), id: source, locator: '虚构试验记录 · ' + id,
      content: note, withdrawnOn: withdrawn ? '2026-11-15' : null })
    input.activities.push({ id: activity, phase: 'results', on, batch: id, step: null, note,
      outcome: value ? 'observed' : 'inconclusive', sources: [source] })
    lab.batches.push({ id, activity, startedOn: on, repeatOf: null })
    lab.samples.push({ id: sample, batch: id, step: 'T2', on })
    if (value) lab.measurements.push({ id: 'Z' + n, sample, on, ...criteria, value, source })
  }
  return input
}

export function labDemo(caseId = 'LAB1') {
  return reviewLab(labExample(caseId))
}

export function labBrief(caseId) {
  const { projectId, synthetic, authorized, humanEvaluation, simulatedReview, request, digest,
    target, comparison, batches, handoff } = labDemo(caseId)
  return { contract: 'tsi.lab-brief/1', caseId, synthetic, authorized, humanEvaluation, simulatedReview,
    projectId, requestId: request.id, route: request.route, routeVersion: request.routeVersion,
    digest, target, comparison, batches: batches.map(({ id, outcome, value, reasons, sources }) =>
      ({ id, outcome, value, reasons, sources })), handoff }
}
