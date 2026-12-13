// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { appendProject, compareProjectSnapshots, labBrief, labCaseIds, labDemo, projectRequests,
  projectView, readLabHandoff, readProject, reviewLab } from '../src/index.mjs'
import { labExample } from '../src/lab.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { renderLabReport } from '../src/workbench/lab-report.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tsi-lab-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const cli = (...args) => JSON.parse(execFileSync(process.execPath,
  [fileURLToPath(new URL('../src/project-cli.mjs', import.meta.url)), ...args], { encoding: 'utf8', stdio: 'pipe' }))
const put = (root, input, head) => appendProject(root, input, head?.hash ?? null).snapshot
const example = () => labExample('LAB1')
const valid = () => labExample('LAB2')
const edit = fn => {
  const input = example()
  fn(input.lab, input)
  return input
}

test('all public inputs have a stable handoff and summary with no evaluation or authorization', () => {
  for (const id of labCaseIds) {
    const { snapshot, digest, ...report } = labDemo(id)
    assert.equal(snapshot, null)
    assert.equal(fingerprint(report), digest)
    assert.equal(labBrief(id).digest, digest)
    assert.equal(report.synthetic, true)
    assert.equal(report.authorized, false)
    assert.equal(report.simulatedReview, null)
    assert.equal(report.humanEvaluation, null)
    assert.ok(report.sources.every(s => !Object.hasOwn(s, 'content')))
  }
  assert.deepEqual(labDemo().comparison, { status: 'COMPARABLE', count: 3, min: '91', max: '98', mean: '95' })
  assert.deepEqual(labDemo().handoff.pending, ['LB3', 'LB4'])
  assert.equal(labDemo('LAB2').handoff.status, 'COMPILED')
  assert.deepEqual(labDemo('LAB3').comparison, { status: 'INSUFFICIENT', count: 1, min: null, max: null, mean: null })
  assert.throws(() => labDemo('LAB0'))
})

test('route graph is canonical, permits branching and merging, retains individual input ports', () => {
  const input = edit(l => {
    for (const s of l.steps) s.inputs.reverse()
    for (const key of ['steps', 'batches', 'samples', 'measurements']) l[key].reverse()
    l.measurements.find(m => m.id === 'Z1').value = '94.0000'
  })
  const r = reviewLab(input)
  assert.deepEqual(r, labDemo())
  assert.deepEqual(r.steps.map(s => s.id), ['T1', 'T2', 'T3', 'T4'])
  assert.deepEqual(r.steps.at(-1).inputs.map(p => p.from), ['T2', 'T3'])
  assert.equal(r.handoff.material, r.project.product)
})

test('graphs reject cycles, unresolved references, duplicated ports, orphan outputs and wrong products', () => {
  for (const fn of [
    l => { l.steps = [] }, l => { l.steps[0].inputs = [] }, l => { l.steps[1].id = 'T1' },
    l => { l.steps[3].inputs[1].port = 'I1' }, l => { l.steps[2].inputs[0].from = 'T9' },
    l => { l.steps[1].inputs[0].material = 'M9' }, l => { l.steps[3].inputs.pop() },
    l => { Object.assign(l.steps[0].inputs[0], { from: 'T2', material: 'M3' }) },
    l => { l.steps[3].output = 'M9' }, l => { l.steps[1].operation = 'unknown' },
    l => { l.target.step = 'T9' }, l => { l.steps[0].inputs[0].hidden = 1 }
  ]) assert.throws(() => reviewLab(edit(fn)), TypeError, String(fn))
})

test('one batch gets one vote, including a separate repeat, with no count inflation from samples or injections', () => {
  const r = labDemo()
  assert.equal(r.batches[0].value, '96') // ((94 + 96) / 2 + 97) / 2
  assert.equal(r.batches[4].repeatOf, 'LB3')
  assert.equal(r.batches[4].value, '98')
  assert.equal(r.batches[2].value, null)
  assert.deepEqual(r.batches[2].reasons, ['failed'])
  assert.deepEqual(r.measurements.find(m => m.sample === 'S7').reasons, ['step_mismatch'])
  const v = valid()
  v.lab.measurements[0].value = '0'
  v.lab.measurements.push({ ...v.lab.measurements[0], id: 'Z99', value: '0.000001' })
  assert.equal(reviewLab(v).batches[0].value, '0.000001')
  const trace = reviewLab(edit(l => { l.target.step = 'T2' }))
  assert.equal(trace.batches[0].value, '89')
  assert.equal(trace.comparison.count, 1)
  assert.equal(trace.comparison.mean, null)
})

test('matching readings cannot hide conflicting methods, bases or units, while other metrics stay separate', () => {
  const r = reviewLab(edit(l => {
    Object.assign(l.measurements[0], { method: 'M8', methodVersion: 8, basis: 'area', unit: 'ppm' })
  }))
  assert.equal(r.batches[0].value, null)
  assert.deepEqual(r.batches[0].reasons, ['method_mismatch', 'method_version_mismatch', 'basis_mismatch', 'unit_mismatch'])
  assert.equal(r.comparison.count, 2)
  const v = valid()
  v.lab.measurements.push({ ...v.lab.measurements[0], id: 'Z99', metric: 'assay', methodVersion: 8 })
  assert.deepEqual(reviewLab(v).comparison, labDemo('LAB2').comparison)
  v.lab.measurements[0].metric = 'impurity'
  assert.deepEqual(reviewLab(v).batches[0].reasons, ['metric_mismatch'])
})

test('different analytes in one method cannot be pooled, and named targets require every analyte', () => {
  const input = labExample('LAB3')
  input.lab.target.analyte = 'I1'
  assert.throws(() => reviewLab(input))
  for (const m of input.lab.measurements) m.analyte = 'I1'
  input.lab.measurements.push({ ...input.lab.measurements[0], id: 'Z99', analyte: 'I2', value: '500' })
  const r = reviewLab(input)
  assert.equal(r.batches[0].value, '21')
  assert.deepEqual(r.measurements.at(-1).reasons, ['analyte_mismatch'])
  assert.match(renderLabReport(r), /I2杂质/)
  input.lab.target.analyte = 'I3'
  assert.deepEqual(reviewLab(input).batches[0].reasons, ['analyte_mismatch'])
  delete input.lab.target.analyte
  assert.throws(() => reviewLab(input))
})

test('missing readings, failed runs and source restrictions remain explicit at zero comparable batches', () => {
  const v = valid()
  v.lab.measurements.splice(0, 2)
  v.lab.samples.shift()
  Object.assign(v.sources[2], { withdrawnOn: v.request.asOf, uses: ['design'], until: '2026-11-17' })
  v.activities[2].outcome = 'failed'
  const r = reviewLab(v)
  assert.deepEqual(r.batches.map(b => b.reasons), [['no_sample'], ['no_measurement'], ['failed', 'source_gap']])
  assert.deepEqual(r.gaps.map(g => g.reason), ['use_not_allowed', 'out_of_window', 'withdrawn'])
  assert.deepEqual(r.comparison, { status: 'INSUFFICIENT', count: 0, mean: null, min: null, max: null })
  assert.equal(r.handoff.status, 'GAPS')
})

test('require complete one-to-one activity, batch and sample lineage with bounded chronological data', () => {
  for (const fn of [
    (_, v) => { v.contract = 'tsi.project/1' }, (_, v) => { v.request.stage = 'pilot' },
    (_, v) => { v.synthetic = false }, (_, v) => { v.sources[1].kind = 'literature' },
    (_, v) => { v.activities[1].step = 'T4' }, l => { l.batches.pop() },
    l => { l.batches[0].activity = 'AC2' }, l => { l.batches[0].repeatOf = 'LB1' },
    l => { l.batches[0].repeatOf = 'LB2' }, l => { l.batches[4].repeatOf = 'LB9' },
    l => { l.samples[0].batch = 'LB9' }, l => { l.samples[0].step = 'T9' },
    l => { l.samples[0].on = '2026-10-31' }, l => { l.measurements[0].on = '2026-11-02' },
    l => { l.measurements[0].sample = 'S2' }, l => { l.measurements[0].source = 'SR2' },
    l => { l.measurements[0].on = '2026-11-04' }, l => { l.measurements[0].methodVersion = 1.5 },
    l => { l.samples.push(l.samples[0]) }, l => { l.measurements.push(l.measurements[0]) },
    l => { l.samples.length = 513 }, l => { l.measurements[0].unit = 'g' },
    l => { l.measurements[0].humanEvaluation = 1 }, l => { l.samples[0].on = '2026-02-29' },
    l => { l.measurements = new Proxy(l.measurements, {}) },
    l => { Object.defineProperty(l.steps[0], 'id', { get() { throw new Error('getter invoked') } }) }
  ]) assert.throws(() => reviewLab(edit(fn)), TypeError, String(fn))
  for (const value of [null, -1, 10, '1e2', '00', '-1', '1.0000001', '100.000001', 'NaN', '']) {
    assert.throws(() => reviewLab(edit(l => { l.measurements[0].value = value })))
  }
  const v = labExample('LAB3')
  v.lab.measurements[0].value = '1000000'
  assert.equal(reviewLab(v).batches[0].value, '1000000')
  v.lab.measurements[0].value = '1000000.000001'
  assert.throws(() => reviewLab(v))
})

test('pin project, graph, target and lab identities across requests and replay after withdrawal', t => {
  const root = fixture(t)
  const v = example()
  const p1 = put(root, v)
  assert.equal(p1.labDigest, reviewLab(v).digest)
  assert.equal(appendProject(root, v, p1.hash).created, false)
  const p2 = put(root, valid(), p1)
  for (const change of [
    l => { l.target.methodVersion++ }, l => { l.measurements[0].value = '0' },
    l => { l.steps[1].operation = 'reaction' }, l => { l.measurements.pop() },
    l => { l.samples[1].on = '2026-11-02' }, l => { l.batches[4].repeatOf = null },
    (l, x) => { delete x.lab; x.contract = 'tsi.project/1'; x.activities[0].step = null }
  ]) assert.throws(() => put(root, edit(change), p2))
  const collision = labExample('LAB3')
  collision.request.route = 'R1'
  assert.throws(() => put(root, collision, p2), /路线/)
  const other = labExample('LAB3')
  other.lab.measurements[0].id = 'Z1'
  assert.throws(() => put(root, other, p2), /跨请求/)
  v.sources[1].withdrawnOn = '2026-11-16'
  v.lab.measurements.push({ ...v.lab.measurements[0], id: 'Z91', value: '36' })
  const p3 = put(root, v, p2)
  const report = readLabHandoff(root, 'PJ3', 3)
  assert.equal(report.batches[0].value, null)
  assert.equal(report.snapshot.hash, p3.hash)
  assert.equal(report.digest, p3.labDigest)
  assert.deepEqual(readLabHandoff(root, 'PJ3', 1), { ...labDemo(), snapshot: { version: 1, hash: p1.hash } })
  const diff = compareProjectSnapshots(root, 'PJ3', 1, 3)
  assert.deepEqual(diff.measurements.added, ['Z91'])
  assert.deepEqual(diff.sources.changed, ['SR1'])
  assert.ok(diff.changes.includes('lab.measurements'))
  assert.deepEqual(projectRequests(root, 'PJ3').requests[0].versions, [1, 3])
  assert.equal(projectView(root, 'PJ3').snapshots[0].policy, 'synthetic-project/2')
  const file = join(root, 'project-PJ3', '00000003.json')
  const { hash, ...body } = readProject(root, 'PJ3')
  body.labDigest = 'a'.repeat(64)
  writeFileSync(file, JSON.stringify({ ...body, hash: fingerprint(body) }) + '\n')
  assert.throws(() => readLabHandoff(root, 'PJ3', 1), /快照链/)
})

test('printable report has no active content or source text and distinguishes raw results from evidence gaps', () => {
  const v = example()
  v.activities[1].note = '<img src=x onerror=alert(1)>'
  v.sources[0].content = 'not for distribution'
  const report = reviewLab(v)
  const html = renderLabReport(report)
  assert.match(html, /&lt;img src=x/)
  assert.doesNotMatch(html, /<img|<script|not for distribution/i)
  for (const expected of [report.digest, '未入库', '小试失败', '方法版本不同', '95%', 'T4', 'LB5']) {
    assert.ok(html.includes(expected))
  }
})

test('CLI supports preview, editable templates, immutable handoff files and mixed project versions', t => {
  const root = fixture(t)
  const input = join(root, 'my.json'), output = join(root, 'report.json'), html = join(root, 'report.html')
  assert.deepEqual(cli('lab', 'LAB1'), labDemo())
  cli('lab-template', 'LAB1', input)
  assert.deepEqual(cli('lab', input), labDemo())
  const saved = cli('save', root, input, 'new')
  const { digest } = cli('handoff', root, 'PJ3', '1', output)
  const r = JSON.parse(readFileSync(output))
  assert.equal(digest, labDemo().digest)
  assert.equal(r.snapshot.hash, saved.hash)
  assert.throws(() => cli('handoff', root, 'PJ3', '1', output))
  assert.throws(() => cli('handoff', root, 'PJ3', '1', join(root, 'project-PJ3', 'report.html')))
  cli('state', root, 'PJ3', 'paused', saved.hash)
  assert.throws(() => cli('handoff', root, 'PJ3', '2'))
  cli('handoff', root, 'PJ3', '1', html)
  assert.ok(readFileSync(html, 'utf8').includes(saved.hash))
  assert.deepEqual(readLabHandoff(root, 'PJ3', 1), r)
})
