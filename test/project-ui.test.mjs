// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { Script } from 'node:vm'
import { projectDemo } from '../src/project.mjs'
import { buildPage } from '../src/workbench/page.mjs'

function page(hash = '#project') {
  const html = buildPage()
  const nodes = { data: { textContent: html.match(/id="data">([\s\S]*?)<\/script>/)[1] } }
  const document = {
    getElementById: id => nodes[id] ??= {},
    addEventListener() {}, scrollTo() {},
    querySelector: key => key === 'meta[name=tsi-token]' ? { content: '' } : null
  }
  const files = []
  const code = html.match(/<script>([\s\S]*?)<\/script>/)[1]
  const ui = new Script(code + '\nsaveRevisionFile = save; ({act, projectSelect, loadProject, isProjectView})')
    .runInNewContext({ document, window: document, location: { hash }, TextDecoder,
      save: (name, data) => files.push({ name, view: JSON.parse(data) }) })
  return { ...ui, files, content: () => nodes.main.innerHTML }
}

const file = data => new Blob([JSON.stringify(data)])

test('public project bookmarks and comparisons use the same snapshots as the CLI', async () => {
  const { content, act, projectSelect, files } = page('#project/2')
  const view = projectDemo()
  const [first, moved, added] = view.snapshots
  assert.ok(content().includes(moved.hash))
  assert.match(content(), /已撤回/)
  assert.match(content(), /<small>产线<\/small>[\s\S]*L1[\s\S]*L2/)
  projectSelect('project-version', '0')
  assert.ok(content().includes(first.hash))
  assert.match(content(), /首版快照/)
  assert.doesNotMatch(content(), /已撤回|id="project-base"/)
  projectSelect('project-version', '2')
  assert.ok(content().includes(added.hash))
  assert.doesNotMatch(content(), /<small>产线<\/small>/)
  projectSelect('project-base', '0')
  assert.match(content(), /<small>产线<\/small>/)
  assert.match(content(), /失败/)
  await act('export')
  assert.deepEqual(files, [{ name: 'TSI-project-PJ1.json', view }])
  assert.ok(page('#project/constructor').content().includes(added.hash))
})

test('a local view stays unverified, escapes text, preserves the original on error and is cleared on exit', async () => {
  const { loadProject, act, files, content } = page()
  const view = projectDemo()
  const last = view.snapshots.at(-1)
  last.project.name = '<img src="/PRIVATE">'
  last.activities[0].note = '<script>alert(1)</script>'
  await loadProject(file(view))
  assert.match(content(), /未验证/)
  assert.match(content(), /&lt;img/)
  assert.match(content(), /&lt;script&gt;/)
  assert.doesNotMatch(content(), /<img|<script/)
  await loadProject(file({ ...view, authorized: true }))
  assert.match(content(), /打开失败/)
  await act('export')
  assert.deepEqual(files[0].view, view)
  await act('page/routes')
  await act('page/project')
  assert.doesNotMatch(content(), /未验证|PRIVATE|打开失败/)
  let finish
  const pending = loadProject({ size: 10, arrayBuffer: () => new Promise(resolve => { finish = resolve }) })
  await act('page/routes')
  finish(await file(view).arrayBuffer())
  await pending
  await act('page/project')
  assert.doesNotMatch(content(), /未验证|PRIVATE/)
})

test('reject malformed views, broken links, extra fields, evaluation data and oversized files before display', async () => {
  const { isProjectView, loadProject, content } = page()
  const demo = projectDemo()
  assert.ok(isProjectView(demo))
  for (const invalidate of [
    s => { s.parent = null }, s => { s.request.stage = 'constructor' },
    s => { s.project.id = 'X1' }, s => { s.humanEvaluation = 0 }, s => { s.simulatedReview = {} },
    s => { s.sources[0].content = 'private' }, s => { s.activities[0].sources = ['XX99'] },
    s => { s.gaps[0].activity = 'XX99' }, s => { s.dossierStatus = null },
    s => { s.activities[0].outcome = 'observed' }
  ]) {
    const view = structuredClone(demo)
    invalidate(view.snapshots[1])
    assert.ok(!isProjectView(view))
  }
  let read = false
  await loadProject({ size: 4194305, arrayBuffer() { read = true } })
  assert.equal(read, false)
  assert.match(content(), /打开失败/)
  const empty = structuredClone(demo)
  empty.snapshots = empty.snapshots.slice(0, 1)
  Object.assign(empty.snapshots[0], { activities: [], sources: [], request: null, dossierStatus: null })
  await loadProject(file(empty))
  assert.match(content(), /本版仅记录项目管理信息/)
  assert.doesNotMatch(content(), /undefined|打开失败/)
})
