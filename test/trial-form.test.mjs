// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Script } from 'node:vm'
import { demoInput } from '../src/dossier.mjs'
import { reviewDossier } from '../src/intake.mjs'
import { makeBallot } from '../src/core/independent.mjs'
import { createPlan, issue, scriptKey, validateAnswer } from '../src/core/trial-design.mjs'
import { renderTrialForm } from '../src/workbench/trial-form.mjs'

const before = reviewDossier(demoInput('R1'))
const after = reviewDossier(demoInput('R2'))
const packet = {
  ...makeBallot(before, after, 'a'.repeat(64), 'A', 'b'.repeat(64)),
  checks: [{ id: 'supply.qualification.X2', label: '供应资质 · X2' },
    { id: 'equipment.fit.T2', label: '设备能力 · T2' }, { id: 'balance.step.T1', label: '工序收支 · T1' }],
  brief: null
}
const brief = { summary: '仅参考材料', impact: '请核对变化范围',
  gaps: [{ id: 'equipment.fit.T2', explanation: '核对范围摘要', refs: ['C2'] }],
  actions: [{ role: 'procurement', action: '核查资质', refs: ['X2', 'Z2'] }] }
const reviewer = 'V101'
const data = { provider: 'SECRET0', caseId: 'CASE123', reviewer, group: 'SECRET1', status: 'SECRET2' }

test('real pilot materials expose the same evidence and questions in each condition without revealing assignment', () => {
  const slots = issue(createPlan({ mode: 'scripted', secret: scriptKey, pilot: true }))
  const groups = Map.groupBy(slots, s => s.id)
  assert.equal(groups.size, 6)
  for (const [id, group] of groups) {
    const material = new Set()
    for (const slot of group) {
      const html = renderTrialForm(slot.packet)
      assert.equal(html.includes('id="trial-brief"'), slot.packet.brief !== null)
      for (const privateValue of [id, slot.arm, slot.reviewer, scriptKey]) assert.ok(!html.includes(privateValue))
      material.add(html.split('<main>')[1].split('</main>')[0].replace(slot.packet.code, ''))
    }
    assert.equal(material.size, 1)
  }
})

test('different conditions share identical factual evidence and neutral questions, with no answers or identifiers in source', () => {
  const draft = structuredClone(packet)
  Object.assign(draft, data)
  Object.assign(draft.facts[0].before, { ...data, authorizationRef: 'AUTH731' })
  Object.assign(draft.checks[0], data)
  const blank = renderTrialForm(draft)
  const guided = renderTrialForm({ ...draft, brief: { ...brief, ...data } })
  const material = html => html.split('<main>')[1].split('</main>')[0]
  assert.equal(material(blank), material(guided))
  for (const html of [blank, guided]) {
    assert.match(html, /id="trial-sheet"[^>]* hidden\b/)
    assert.doesNotMatch(html, /<input[^>]+\bchecked\b|SECRET|AUTH731|CASE123|V101|U1|PASS|UNKNOWN|BLOCK/)
    for (const item of packet.checks) {
      assert.ok(html.includes(item.label))
      for (const name of ['unresolved', 'block']) assert.ok(html.includes('name="' + name + '" value="' + item.id + '"'))
    }
    assert.equal(html.match(/name="ref"/g).length, packet.facts.length)
    assert.equal(html.match(/name="status"/g).length, 3)
    assert.equal(html.match(/name="confidence"/g).length, 5)
    for (const field of [before.digest, after.digest, 'a'.repeat(64), 'b'.repeat(64)]) assert.ok(!html.includes(field))
  }
  assert.doesNotMatch(blank, /trial-brief|建议核对|仅参考材料|核对范围摘要|请核对变化范围|核查资质/)
  assert.match(guided, /id="trial-brief"/)
  assert.match(guided, /href="#trial-check-equipment.fit.T2"/)
  assert.match(guided, /href="#trial-ref-C2"/)
  assert.match(guided, /核查资质/)
})

test('the form is self-contained, hashes inline resources and rejects ambiguous or external references', () => {
  const hostile = structuredClone(packet)
  hostile.facts[0].before.line = '</td><script>attack()</script>'
  hostile.checks[0].label = '<svg onload="attack()">'
  hostile.brief = { ...brief, summary: '</p><img src="data:">' }
  const html = renderTrialForm(hostile)
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /&lt;svg/)
  assert.match(html, /&lt;img/)
  assert.match(html, /default-src 'none'; connect-src 'none'/)
  assert.match(html, /form-action 'none'/)
  assert.doesNotMatch(html, /<[^>]+(?: src=| href="(?!#)| on\w+=)|unsafe-inline|fetch\(|localStorage|sessionStorage|innerHTML/i)
  for (const tag of ['style', 'script']) {
    const source = html.split('<' + tag + '>')[1].split('</' + tag + '>')[0]
    const hash = createHash('sha256').update(source).digest('base64')
    assert.ok(html.includes(tag + "-src 'sha256-" + hash + "'"))
  }
  for (const wrong of [
    { code: '<img>' }, { checks: [] }, { facts: [] }, { facts: [...packet.facts, packet.facts[0]] },
    { checks: [{ id: '"><img>', label: '检查' }] }, { checks: [...packet.checks, packet.checks[0]] },
    { brief: { ...brief, gaps: [{ ...brief.gaps[0], id: 'unknown' }] } },
    { brief: { ...brief, actions: [{ ...brief.actions[0], refs: ['ZZ99'] }] } }
  ]) assert.throws(() => renderTrialForm({ ...packet, ...wrong }), TypeError)
})

// Exercise the actual inline form script against its rendered field names,
// including the explicit start gate and save/re-download behavior.
function session(input = packet) {
  const html = renderTrialForm(input)
  const script = new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1])
  const nodes = Object.fromEntries(Array.from(html.matchAll(/id="trial-([^"]+)"/g), ([, id]) =>
    [id, { value: '', textContent: '', focus() {}, addEventListener(type, callback) { this[type] = callback } }]))
  nodes.code.textContent = packet.code
  const form = nodes.sheet
  const fields = Array.from(html.matchAll(/<input [^>]*?name="([^"]+)" value="([^"]+)"/g),
    ([, name, value]) => ({ name, value, checked: false }))
  form.elements = { status: { value: '' }, confidence: { value: '' } }
  form.querySelectorAll = selector => selector === 'input' ? fields : fields.filter(i => selector === 'input[name=' + i.name + ']')
  form.reset = () => {}
  form.hidden = true
  let now = 60_000
  let tick
  const files = []
  const link = { click() { files.push(link.href) } }
  const document = { getElementById: id => nodes[id.slice(6)], createElement: () => link }
  const URL = { createObjectURL: file => file, revokeObjectURL() {} }
  script.runInNewContext({
    document, URL, Blob, performance: { now: () => now },
    setInterval(fn) { tick = fn }, clearInterval() { tick = null }, setTimeout: fn => fn()
  })
  const change = (name, value, checked = true) => {
    const input = fields.find(f => f.name === name && f.value === value)
    input.checked = checked
    form.change({ target: input })
  }
  return { form, nodes, files, change, fields,
    start: () => nodes.start.click(),
    submit: () => form.submit({ preventDefault() {} }),
    wait: ms => { now += ms; tick?.() },
    answer: async () => JSON.parse(await files.at(-1).text()) }
}

test('no default decision, no auto-download and no time charge until deliberate reveal', async () => {
  const run = session()
  const { form, files, nodes, submit, wait, change } = run
  wait(9_000)
  submit()
  assert.ok(form.hidden && !files.length)
  run.start()
  assert.ok(!form.hidden && nodes.cover.hidden)
  wait(65_203)
  run.start()
  assert.equal(nodes.timer.textContent, '01:05')
  submit()
  assert.match(nodes.feedback.textContent, /原件/)
  change('ref', 'X2')
  nodes.reviewer.value = 'v101'
  submit()
  assert.match(nodes.feedback.textContent, /匿名编号/)
  nodes.reviewer.value = reviewer
  submit()
  assert.match(nodes.feedback.textContent, /手动选择/)
  form.elements.status.value = 'REVIEWABLE'
  submit()
  assert.match(nodes.feedback.textContent, /信心/)
  assert.equal(files.length, 0)
  form.elements.confidence.value = '4'
  submit()
  const answer = await run.answer()
  assert.deepEqual(answer, { code: packet.code, reviewer, status: 'REVIEWABLE', refs: ['X2'],
    blocks: [], unresolved: [], elapsedMs: 65_203, confidence: 4 })
  assert.deepEqual(validateAnswer([{ packet, reviewer }], answer), answer)
  assert.ok(run.fields.every(f => f.disabled))
  wait(30_000)
  submit()
  assert.equal(files.length, 2)
  assert.deepEqual(await run.answer(), answer)
})

test('guidance never selects evidence, blockers are unresolved and global conclusions require consistency', async () => {
  const run = session({ ...packet, brief })
  const { change, nodes, form, submit } = run
  run.start()
  assert.ok(run.fields.every(f => !f.checked))
  nodes.reviewer.value = reviewer
  change('ref', 'Z2')
  change('ref', 'C2')
  form.elements.confidence.value = '5'
  form.elements.status.value = 'NEEDS_REVIEW'
  change('block', 'equipment.fit.T2')
  assert.equal(nodes.issues.textContent, 1)
  assert.equal(nodes.blocks.textContent, 1)
  submit()
  assert.match(nodes.feedback.textContent, /不一致/)
  change('unresolved', 'equipment.fit.T2', false)
  assert.equal(nodes.blocks.textContent, 0)
  change('unresolved', 'supply.qualification.X2')
  change('block', 'equipment.fit.T2')
  form.elements.status.value = 'CONFLICT'
  assert.equal(run.files.length, 0)
  submit()
  const answer = await run.answer()
  assert.deepEqual(answer.unresolved, ['equipment.fit.T2', 'supply.qualification.X2'])
  assert.deepEqual(answer.blocks, ['equipment.fit.T2'])
  assert.deepEqual(answer.refs, ['C2', 'Z2'])
  assert.equal(answer.elapsedMs, 1)
  assert.deepEqual(validateAnswer([{ packet, reviewer }], answer), answer)
})

test('a non-blocking unresolved assessment cannot cite an identifier absent from the original sheet', async () => {
  const run = session()
  run.start()
  run.nodes.reviewer.value = reviewer
  run.form.elements.status.value = 'NEEDS_REVIEW'
  run.form.elements.confidence.value = '3'
  run.change('unresolved', 'supply.qualification.X2')
  run.fields.push({ name: 'ref', value: 'F999', checked: true })
  run.submit()
  assert.equal(run.files.length, 0)
  run.fields.pop()
  run.change('ref', 'X2')
  run.submit()
  const answer = await run.answer()
  assert.deepEqual(validateAnswer([{ packet, reviewer }], answer), answer)
  assert.deepEqual(answer.blocks, [])
})
