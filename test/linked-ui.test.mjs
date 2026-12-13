// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { Script } from 'node:vm'
import { impactDemo, impactExample } from '../src/impact.mjs'
import { compileLab } from '../src/core/lab-review.mjs'
import { webcrypto } from 'node:crypto'
import { buildPage } from '../src/workbench/page.mjs'

const file = data => new Blob([JSON.stringify(data)])
function page(crypto = webcrypto, token = '') {
  const html = buildPage(token)
  const nodes = { data: { textContent: html.match(/id="data">([\s\S]*?)<\/script>/)[1] } }
  const listeners = {}, files = [], location = { hash: '#project' }
  nodes.drawer = { classList: { toggle() {} }, showModal() {}, close() {} }
  const document = {
    getElementById: id => nodes[id] ??= {}, scrollTo() {},
    querySelector: key => key === 'meta[name=tsi-token]' ? { content: token } : null,
    addEventListener: (name, handler) => { (listeners[name] ??= []).push(handler) }
  }
  const code = html.match(/<script>([\s\S]*?)<\/script>/)[1]
  const ui = new Script(code + '\nsaveRevisionFile = save; ({act, loadProject, loadLinkedReports, loadLab, loadPilot, loadImpact, projectSelection, labSelection, pilotSelection, impactSelection})')
    .runInNewContext({ document, window: document, location, TextDecoder, TextEncoder, crypto,
      save: (name, data) => files.push({ name, report: JSON.parse(data) }) })
  return { ...ui, files, location, emit: (name, e) => listeners[name].forEach(fn => fn(e)),
    content: () => nodes.main.innerHTML, drawer: () => nodes.drawer.innerHTML }
}

function reports(id = 'IMP1') {
  const { view, records } = impactExample()
  const impact = impactDemo(id)
  const { pilotReview, version, hash } = records[impact.after.version - 1]
  const source = records[pilotReview.lab.version - 1]
  const lab = compileLab(source.input, source.gaps, source.engine)
  return { project: view, pilot: { ...pilotReview, snapshot: { version, hash } },
    impact, lab: { ...lab, snapshot: { version: source.version, hash: source.hash } } }
}
const filesOf = data => Object.values(data).map(file)
const clear = ui => {
  for (const page of ['project', 'lab', 'pilot', 'impact']) {
    assert.equal(ui[page + 'Selection'].local, null)
    assert.equal(ui[page + 'Selection'].pending, null)
  }
  assert.doesNotMatch(ui.content(), /清除整组/)
}

test('an unordered CLI set pins the requested versions rather than the head and exports each entire input', async () => {
  const ui = page()
  const group = reports()
  assert.match(ui.content(), /npm run project -- reports STORE/)
  await ui.loadLinkedReports(filesOf(group))
  assert.match(ui.content(), /三份报告正文摘要与版本引用一致/)
  assert.match(ui.content(), /未验证项目视图/)
  assert.equal(ui.projectSelection.current, 2)
  assert.equal(ui.projectSelection.base, 1)
  assert.equal(group.project.snapshots.length, 7)
  ui.emit('change', { target: { id: 'project-version', value: '4' } })
  assert.equal(ui.projectSelection.current, 2)
  for (const key of ['project','lab','pilot','impact']) {
    await ui.act('page/' + key)
    assert.match(ui.content(), /清除整组/)
    assert.doesNotMatch(ui.content(), /type="file"/)
    if (key === 'pilot') await ui.act('pilot/filter:pending')
    if (key === 'impact') await ui.act('impact/gap:opened')
    await ui.act('export')
    assert.deepEqual(ui.files.at(-1).report, group[key])
  }
  await ui.act('page/pilot')
  assert.equal(ui.pilotSelection.filter, 'pending')
  await ui.act('project/unlink')
  clear(ui)
})

test('reject wrong versions, forged references, corrupted bodies, duplicates and oversized files without replacing the view', async () => {
  const ui = page()
  const r = reports()
  await ui.loadProject(file(r.project))
  assert.match(ui.content(), /reports STORE PJ4 6 7 NEW_DIR/)
  const wrong = reports('IMP2')
  for (const group of [
    { ...r, pilot: wrong.pilot },
    { ...r, lab: { ...r.lab, snapshot: null } },
    { ...r, impact: wrong.impact },
    { ...r, project: { ...r.project, projectId: 'Z7' } },
    { ...r, lab: { ...r.lab, snapshot: r.pilot.snapshot } },
    { ...r, pilot: { ...r.pilot, snapshot: { ...r.pilot.snapshot, hash: 'a'.repeat(64) } } },
    { ...r, impact: { ...r.impact, digest: 'b'.repeat(64) } },
    { ...r, impact: { ...r.impact, changes: [] } },
    { ...r, pilot: { ...r.pilot, compliance: [] } },
    { ...r, lab: { ...r.lab, target: { ...r.lab.target, method: 'Z2' } } },
    { ...r, lab: r.pilot }
  ]) {
    await ui.loadLinkedReports(filesOf(group))
    assert.match(ui.content(), /关联失败/)
    assert.equal(ui.projectSelection.linked, false)
  }
  const huge = { size: 4194305, arrayBuffer: () => { throw new Error('should not read') } }
  await ui.loadLinkedReports([file(r.project), file(r.lab), file(r.pilot), huge])
  assert.match(ui.content(), /每份不超过 4 MiB/)
  await ui.act('export')
  assert.deepEqual(ui.files[0].report, r.project)
})

test('clear the whole set on navigation, pagehide or hashchange and ignore a late digest result', async () => {
  const group = reports('IMP4')
  let release, start
  const blocked = new Promise(resolve => { release = resolve })
  const triggered = new Promise(resolve => { start = resolve })
  const ui = page({ subtle: { async digest(...args) { start(); await blocked; return webcrypto.subtle.digest(...args) } } }, 'local')
  const pending = ui.loadLinkedReports(filesOf(group))
  await triggered
  await ui.act('page/routes')
  await ui.act('page/project')
  release()
  await pending
  clear(ui)
  for (const action of ['page/routes','pagehide','hashchange']) {
    await ui.act('page/project')
    await ui.loadLinkedReports(filesOf(group))
    await ui.act('page/impact')
    assert.match(ui.content(), /清除整组/)
    if (action.startsWith('page/')) await ui.act(action)
    else ui.emit(action)
    clear(ui)
  }
})

test('without browser digest support the original independent readers remain available and unverified', async () => {
  const ui = page(null)
  const group = reports()
  await ui.loadLinkedReports(filesOf(group))
  assert.match(ui.content(), /浏览器不支持本地摘要核对/)
  for (const [key, reader] of [['lab',ui.loadLab],['pilot',ui.loadPilot],['impact',ui.loadImpact]]) {
    await ui.act('page/' + key)
    await reader(file(group[key]))
    assert.match(ui.content(), /本地文件 · 未验证/)
    await ui.act('export')
    assert.deepEqual(ui.files.at(-1).report, group[key])
  }
  await ui.act('page/project')
  clear(ui)
})
