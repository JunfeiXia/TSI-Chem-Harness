// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { Script } from 'node:vm'
import { labCaseIds, labDemo, labExample, reviewLab } from '../src/lab.mjs'
import { exampleTimeline } from '../src/core/projects.mjs'
import { buildPage } from '../src/workbench/page.mjs'

function page(hash = '#lab') {
  const html = buildPage()
  const nodes = { data: { textContent: html.match(/id="data">([\s\S]*?)<\/script>/)[1] } }
  const listeners = {}, files = []
  const document = {
    getElementById: id => nodes[id] ??= {}, scrollTo() {},
    querySelector: key => key === 'meta[name=tsi-token]' ? { content: '' } : null,
    addEventListener: (name, handler) => { listeners[name] = handler }
  }
  const code = html.match(/<script>([\s\S]*?)<\/script>/)[1]
  const ui = new Script(code + '\nsaveRevisionFile = save; ({act, loadLab, isLabReport, loadProject})')
    .runInNewContext({ document, window: document, location: { hash }, TextDecoder,
      save: (name, data) => files.push({ name, report: JSON.parse(data) }) })
  return { ...ui, files, listeners, content: () => nodes.main.innerHTML }
}

const file = data => new Blob([JSON.stringify(data)])

test('named analytes must cover target and readings together, and long gap lists stay complete on export', async () => {
  const { loadLab, content, isLabReport, act, files } = page()
  const view = labDemo('LAB3')
  view.target.analyte = 'I1'
  assert.equal(isLabReport(view), false)
  for (const m of view.measurements) m.analyte = 'I1'
  view.measurements[1].analyte = 'I2'
  view.measurements[1].reasons = ['analyte_mismatch']
  view.gaps = Array(41).fill(view.gaps[0])
  assert.equal(isLabReport(view), true)
  await loadLab(file(view))
  await act('lab/batch:LB31')
  assert.match(content(), /杂质 · I1/)
  assert.match(content(), /杂质 · I2/)
  assert.match(content(), /分析对象不同/)
  assert.match(content(), /仅显示前 40 条来源缺口/)
  await act('export')
  assert.deepEqual(files[0].report, view)
  delete view.target.analyte
  assert.equal(isLabReport(view), false)
})

test('a project timeline flags new analyses even when the activity records are unchanged', async () => {
  const { loadProject, content } = page('#project')
  const input = labExample('LAB2')
  const updated = structuredClone(input)
  updated.lab.measurements.push({ ...updated.lab.measurements[0], id: 'Z99', value: '20' })
  const { view } = exampleTimeline([input, updated].map((input, i) =>
    ({ input, revision: null, recordedAt: '2026-11-2' + i + 'T00:00:00.000Z' })))
  await loadProject(file(view))
  assert.match(content(), /分析记录[\s\S]*V2 有变化/)
  assert.match(content(), /project -- diff STORE PJ3 1 2/)
  assert.match(content(), /project -- handoff STORE PJ3 2 handoff.json/)
})

test('empty batches and absent samples stay distinct and do not produce numeric summary statistics', async () => {
  const { content, loadLab } = page()
  const input = labExample('LAB2')
  input.lab.samples = []
  input.lab.measurements = []
  await loadLab(file(reviewLab(input)))
  assert.match(content(), /无样品记录/)
  input.lab.batches = []
  input.activities = []
  input.sources = []
  await loadLab(file(reviewLab(input)))
  assert.match(content(), /尚无小试记录/)
  assert.doesNotMatch(content(), /undefined|NaN|打开失败/)
})

test('the lab bookmarks and export reproduce all three public handoffs with their exact comparison fields', async () => {
  for (const id of labCaseIds) {
    const { files, act, content, isLabReport } = page('#lab/' + id)
    const report = labDemo(id)
    assert.ok(isLabReport(report))
    assert.ok(content().includes(report.digest))
    assert.doesNotMatch(content(), /undefined|NaN/)
    if (report.comparison.count < 2) assert.match(content(), /同口径批次不足/)
    else assert.ok(content().includes(report.comparison.mean + ' ' + report.target.unit))
    if (report.handoff.status === 'COMPILED') assert.match(content(), /已汇编/)
    await act('export')
    assert.deepEqual(files, [{ name: 'TSI-handoff-' + report.projectId + '-' + report.request.id + '.json', report }])
  }
  assert.ok(page('#lab/constructor').content().includes(labDemo().digest))
})

test('step inputs, repeated analyses, off-target samples, exclusions and missing readings remain traceable', async () => {
  const { act, content } = page('#project')
  assert.match(content(), /小试比较与交接/)
  await act('page/lab')
  assert.match(content(), /T2 · M3 → I1/)
  assert.match(content(), /T3 · M4 → I2/)
  assert.match(content(), /Z1 · 含量[\s\S]*Z2 · 含量/)
  await act('lab/step:T1')
  assert.match(content(), /外部 · M1 → I1/)
  await act('lab/sample:S6')
  assert.match(content(), /Z3 · 含量/)
  await act('lab/sample:S7')
  assert.match(content(), /工序不同/)
  await act('lab/filter:pending')
  assert.match(content(), /样品与分析 · LB3/)
  assert.match(content(), /小试失败/)
  await act('lab/batch:LB4')
  assert.match(content(), /未纳入 · 方法版本不同/)
  await act('lab/case:LAB3')
  await act('lab/batch:LB32')
  assert.match(content(), /该样品暂无分析读数/)
  assert.match(content(), /已撤回/)
})

test('local lab reports stay unverified, escape labels, reject broken references and clear on exit', async () => {
  const { act, content, loadLab, isLabReport, files, listeners } = page()
  for (const edit of [
    v => { v.authorized = true }, v => { v.humanEvaluation = 0 }, v => { v.simulatedReview = {} },
    v => { v.request.stage = 'pilot' }, v => { v.projectId = 'XX1' }, v => { v.sources[0].content = 'LOCAL' },
    v => { v.steps[0].inputs[0].from = 'T4' }, v => { v.steps[0].operation = 'constructor' },
    v => { v.target.step = 'X1' }, v => { v.samples[0].batch = 'LB9' }, v => { v.batches[0].activity = 'X2' },
    v => { v.measurements[0].source = 'X3' }, v => { v.measurements[0].step = 'T2' },
    v => { v.comparison.count = 10 }, v => { v.handoff.pending.push('X9') }
  ]) {
    const copy = labDemo()
    edit(copy)
    assert.equal(isLabReport(copy), false, String(edit))
  }
  const view = labDemo()
  view.snapshot = { version: 7, hash: 'a'.repeat(64) }
  view.project.name = '<img src="/LOCAL">'
  view.sources[0].locator = '</small><script>LOCAL</script>'
  await loadLab(file(view))
  assert.match(content(), /本地文件 · 未验证/)
  assert.match(content(), /项目快照 V7/)
  assert.match(content(), /&lt;img/)
  assert.match(content(), /&lt;script&gt;/)
  assert.doesNotMatch(content(), /<script|<img/)
  let read = false
  await loadLab({ size: 4194305, arrayBuffer() { read = true } })
  assert.equal(read, false)
  assert.match(content(), /打开失败/)
  await act('export')
  assert.deepEqual(files[0].report, view)
  listeners.pagehide()
  assert.doesNotMatch(content(), /未验证|LOCAL|打开失败/)
  let finish
  const pending = loadLab({ size: 10, arrayBuffer: () => new Promise(resolve => { finish = resolve }) })
  await act('page/routes')
  finish(await file(view).arrayBuffer())
  await pending
  await act('page/lab')
  assert.doesNotMatch(content(), /未验证|LOCAL|打开失败/)
})
