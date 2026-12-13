// SPDX-License-Identifier: Apache-2.0
import { decimal, micros } from './lab-model.mjs'
import { fingerprint } from './transfer.mjs'

function group(rows, key) {
  const groups = new Map()
  for (const row of rows) {
    if (!groups.has(row[key])) groups.set(row[key], [])
    groups.get(row[key]).push(row)
  }
  return groups
}

function average(values) {
  const sum = values.reduce((total, v) => total + micros(v), 0n)
  const n = BigInt(values.length)
  return decimal((sum + n / 2n) / n)
}

function compare(batches) {
  const values = batches.map(b => b.value).filter(v => v !== null)
  const count = values.length
  if (count < 2) return { status: 'INSUFFICIENT', count, min: null, max: null, mean: null }
  values.sort((a, b) => Number(micros(a) - micros(b)))
  return { status: 'COMPARABLE', count, min: values[0], max: values.at(-1), mean: average(values) }
}

const keys = { method: 'method_mismatch', methodVersion: 'method_version_mismatch',
  basis: 'basis_mismatch', unit: 'unit_mismatch' }
function mismatch(m, target) {
  if (m.step !== target.step) return ['step_mismatch']
  if (m.metric !== target.metric) return ['metric_mismatch']
  if (m.analyte !== target.analyte) return ['analyte_mismatch']
  return Object.entries(keys).filter(([k]) => m[k] !== target[k]).map(([, reason]) => reason)
}

function evaluate(b, activity, samples, readings, target, gaps) {
  const { outcome, note, sources, on } = activity
  const reasons = new Set()
  if (outcome !== 'observed') reasons.add(outcome)
  if (gaps.has(activity.id)) reasons.add('source_gap')
  const selected = readings.filter(m => m.step === target.step)
  const metric = selected.filter(m => m.metric === target.metric)
  const matching = metric.filter(m => m.analyte === target.analyte)
  // Do not cherry-pick matching injections from a mixture of methods.
  if (!samples.length) reasons.add('no_sample')
  else if (!samples.some(s => s.step === target.step)) reasons.add('step_mismatch')
  else if (!selected.length) reasons.add('no_measurement')
  else if (!metric.length) reasons.add('metric_mismatch')
  else if (!matching.length) reasons.add('analyte_mismatch')
  for (const m of matching) for (const why of m.reasons) reasons.add(why)
  let value = null
  if (!reasons.size) {
    const sampleValues = [...group(matching, 'sample').values()].map(ms => average(ms.map(m => m.value)))
    value = average(sampleValues)
  }
  return { ...b, outcome, note, sources, on, value, reasons: [...reasons] }
}

// Only normalized project facts reach this calculation. The business digest
// is independent of the local journal's publication time and parent hash.
export function compileLab({ project, request, activities, sources, lab }, gaps, engine) {
  const { steps, target, samples } = lab
  const bySample = new Map(samples.map(s => [s.id, s]))
  const byActivity = new Map(activities.map(a => [a.id, a]))
  const open = new Set(gaps.map(g => g.activity))
  const measurements = lab.measurements.map(row => {
    const { batch, step } = bySample.get(row.sample)
    const m = { ...row, batch, step }
    return { ...m, reasons: mismatch(m, target) }
  })
  const byBatch = group(measurements, 'batch')
  const taken = group(samples, 'batch')
  const batches = lab.batches.map(b => evaluate(b, byActivity.get(b.activity), taken.get(b.id) ?? [],
    byBatch.get(b.id) ?? [], target, open))
  const comparison = compare(batches)
  const last = steps.at(-1)
  const pending = batches.filter(b => b.value === null).map(b => b.id)
  const status = pending.length || gaps.length || comparison.count < 2 ? 'GAPS' : 'COMPILED'
  const report = { contract: 'tsi.lab-handoff/1', policy: 'synthetic-lab/1', engine, projectId: project.id,
    synthetic: true, authorized: false, humanEvaluation: null, simulatedReview: null,
    project, request, steps, target, activities, batches, samples, measurements,
    sources: sources.map(({ content, ...s }) => ({ ...s, digest: fingerprint(content) })),
    gaps, comparison, handoff: { status, outputStep: last.id, material: last.output, pending } }
  return { ...report, digest: fingerprint(report) }
}
