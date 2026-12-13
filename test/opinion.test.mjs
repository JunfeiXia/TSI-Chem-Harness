// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { Script } from 'node:vm'
import { applyChange, beginChange, opinionReasons } from '../src/core/change-control.mjs'
import { reviewRoles } from '../src/core/review-scope.mjs'
import { demoInput } from '../src/dossier.mjs'
import { reviewDossier } from '../src/intake.mjs'
import { renderOpinion } from '../src/workbench/opinion.mjs'

function fixture(role = 'quality') {
  const team = Object.fromEntries(['owner', ...reviewRoles, 'A', 'B', 'C'].map((key, i) => [key, 'P' + i]))
  const from = '1'.repeat(64)
  const to = '2'.repeat(64)
  const lookup = hash => {
    const version = hash === from ? 1 : 2
    return { hash, version, dossierId: 'E1', report: reviewDossier(demoInput('R' + version)) }
  }
  const state = beginChange({ type: 'open', id: 'Y1', from, to, requestRef: 'G1', reason: 'SUPPLIER', team },
    lookup, 'a'.repeat(64))
  const tasks = state.tasks.filter(t => t.role === role)
  const report = state.target.report
  const refs = new Set(tasks.flatMap(t => t.refs))
  const checks = new Set(tasks.flatMap(t => t.checks))
  const records = Object.values(report.tables).flat().filter(r => refs.has(r.ref)).map(row => {
    const { authorizationRef, reviewer, ...data } = row
    return reviewer === undefined ? data : { ...data, hasReviewer: Boolean(reviewer) }
  })
  const packet = { id: 'Y1', dossierId: 'E1', binding: state.binding, role, reviewer: team[role], from: 1, to: 2,
    tasks, records, findings: report.findings.filter(f => checks.has(f.id)) }
  return { packet, state }
}

test('role packets have one selector per allowed reference per task and no default decision', () => {
  for (const role of reviewRoles) {
    const { packet } = fixture(role)
    const html = renderOpinion(packet)
    assert.equal((html.match(/<section data-task=/g) ?? []).length, packet.tasks.length)
    assert.equal((html.match(/<template id="record-/g) ?? []).length, packet.records.length)
    assert.doesNotMatch(html, /<[^>]+(?: src=| href=| checked\b| selected\b| on\w+=)|unsafe-inline|fetch\(|localStorage|sessionStorage/i)
    assert.match(html, /default-src 'none'; connect-src 'none'/)
    assert.match(html, /form-action 'none'/)
    for (const name of ['script', 'style']) {
      const source = html.split('<' + name + '>')[1].split('</' + name + '>')[0]
      const hash = createHash('sha256').update(source).digest('base64')
      assert.ok(html.includes(name + "-src 'sha256-" + hash + "'"))
    }
    for (const task of packet.tasks) {
      const card = html.split('data-task="' + task.id + '"')[1].split('</section>')[0]
      const options = [...card.matchAll(/name="ref" value="([^"]+)"/g)].map(m => m[1])
      assert.deepEqual(options, task.refs)
      assert.equal(card.includes('value="ACCEPT"'), !task.unresolved.length)
      for (const id of task.checks) assert.ok(card.includes(id))
    }
  }
})

test('only task records appear, with escaped display values, no prior votes, author IDs or private notes', () => {
  const { packet } = fixture()
  packet.records[0].line = '</template><script>alert(1)</script>'
  packet.records[0].authorizationRef = 'SECRET1'
  packet.records[1].reviewer = 'SECRET2'
  packet.records.push({ ref: 'H1', supplier: 'SECRET3' })
  packet.votes = { A: 'SECRET4' }
  packet.findings[0].reason = '<img onerror=alert(1)>'
  packet.tasks[0].refs.push(packet.tasks[0].refs[0])
  const html = renderOpinion(packet)
  assert.doesNotMatch(html, /SECRET|<img|<script>alert/)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.match(html, /&lt;img onerror=/)
  assert.equal((html.match(/name="ref" value="F1"/g) ?? []).length, packet.tasks.length)
  for (const alter of [
    p => { p.binding = '<img>' }, p => { p.tasks = [] }, p => { p.tasks.push(p.tasks[0]) },
    p => { p.tasks[1].role = 'process' }, p => { p.tasks[0].opinion = {} }, p => { p.records.shift() },
    p => { p.tasks[1].unresolved = [] }, p => { p.tasks[0].refs.push('Z2') },
  ]) {
    const p = fixture().packet
    alter(p)
    assert.throws(() => renderOpinion(p), TypeError)
  }
})

// Run the actual browser script against minimal form controls. The downloaded
// JSON is then checked by the same command handler as an imported opinion.
function controls(packet) {
  const events = {}
  const sections = packet.tasks.map(task => {
    const verdict = { value: '', addEventListener(name, fn) { this[name] = fn } }
    const reason = { value: '', replaceChildren(...options) { this.keys = options.map(o => o.key); this.value = '' } }
    const note = { value: '' }
    const boxes = task.refs.map(value => ({ value, checked: false }))
    for (const input of [verdict, reason, note, ...boxes]) input.focus = () => {}
    const inputs = { '[name=verdict]': verdict, '[name=reason]': reason, '[name=noteRef]': note }
    return { dataset: { task: task.id, digest: task.digest, open: String(task.unresolved.length) },
      querySelector: key => inputs[key] ?? {}, querySelectorAll: () => boxes, verdict, reason, note, boxes }
  })
  const { binding, role, reviewer } = packet
  const elements = {
    opinion: { dataset: { binding, role, reviewer }, querySelectorAll: () => sections,
      addEventListener: (name, fn) => { events[name] = fn } },
    progress: {}, feedback: {}, close: { addEventListener() {} },
  }
  const files = []
  const html = renderOpinion(packet)
  const script = new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1])
  script.runInNewContext({
    document: { getElementById: id => elements[id], createElement: () => ({ click() {} }) },
    Option: class { constructor(text, key) { this.key = key } },
    Blob, URL: { createObjectURL(blob) { files.push(blob); return 'blob:local' } }, setTimeout() {},
  })
  return { sections, files, submit: () => events.submit({ preventDefault() {} }) }
}

test('multi-step opinion rejects missing answers, invalid IDs and unresolved acceptance before download', async () => {
  const { state, packet } = fixture()
  const { files, sections, submit } = controls(packet)
  submit()
  const actions = ['ACCEPT', 'REWORK', 'REJECT']
  for (const [i, s] of sections.entries()) {
    s.verdict.value = actions[i]
    s.verdict.change()
    assert.deepEqual(s.reason.keys, ['', ...opinionReasons[actions[i]]])
    s.reason.value = s.reason.keys[1]
    s.note.value = 'N' + i
    s.boxes[0].checked = true
  }
  sections[1].note.value = 'bad'
  submit()
  sections[1].note.value = 'N1'
  sections[1].boxes[0].checked = false
  submit()
  sections[1].boxes[0].checked = true
  sections[1].verdict.value = 'ACCEPT'
  sections[1].reason.value = 'SUPPORTED'
  submit()
  sections[1].verdict.value = 'REWORK'
  submit()
  assert.equal(files.length, 0)
  sections[1].reason.value = 'SCOPE'
  submit()
  assert.equal(files.length, 1)
  const command = JSON.parse(await files[0].text())
  const { binding, reviewer, role } = packet
  assert.deepEqual(command, { type: 'opinion', binding, role, reviewer,
    items: packet.tasks.map((t, i) => ({
      task: t.id, digest: t.digest, verdict: actions[i], reason: ['SUPPORTED', 'SCOPE', 'CONTRADICTION'][i],
      refs: [t.refs[0]], noteRef: 'N' + i,
    })) })
  applyChange(state, command)
  assert.deepEqual(state.tasks.filter(t => t.role === role).map(t => t.opinion.verdict), actions)
})
