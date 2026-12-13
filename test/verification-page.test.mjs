// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { createContext, runInContext } from 'node:vm'
import { compareDemoRevisions, revisionIds, verificationDemo, verificationIds } from '../src/index.mjs'
import { buildPage } from '../src/workbench/page.mjs'
import { changeScenarios, changeDemo } from '../src/change.mjs'

// Exercise the actual inline script with minimal DOM sinks. Browser layout
// and downloads are checked separately from these offline contract tests.
function page(html, hash) {
  const data = html.match(/id="data">([\s\S]*?)<\/script>/)[1]
  const nodes = { header: {}, main: {}, footer: {}, data: { textContent: data },
    drawer: { classList: { toggle() {} }, showModal() { this.open = true }, close() { this.open = false } } }
  const context = createContext({ location: { hash }, window: { addEventListener() {}, scrollTo() {} },
    document: { addEventListener() {}, getElementById: id => nodes[id],
      querySelector: selector => selector.startsWith('meta') ? { content: '' } : null } })
  runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], context)
  const { verification: views, revisions, batch } = JSON.parse(data)
  return { ...nodes, views, revisions, batch, act: context.act }
}

test('batch bookmarks keep the reference separate from the case brief and open linked evidence offline', async () => {
  const html = buildPage()
  const { main, drawer, batch, act } = page(html, '#batch/K055')
  assert.equal(Object.keys(batch.cases).length, 72)
  assert.equal(batch.card.total.exact.count, 72)
  assert.equal(batch.initial.total.exact.count, 71)
  assert.match(batch.desk, /716 项匹配待办/)
  assert.equal(page(html, '#batch/constructor').main.innerHTML, main.innerHTML)
  assert.doesNotMatch(main.innerHTML, /undefined|batch\/send:/)
  for (const cmd of ['gap:0', 'action:0', 'compare', 'change', 'metrics', 'assist']) {
    await act('batch/' + cmd)
    assert.ok(drawer.open)
    assert.doesNotMatch(drawer.innerHTML, /undefined|batch\/send:|\[object Object\]/)
    if (cmd.includes(':')) assert.match(drawer.innerHTML, /本次原件[\s\S]*<details/)
    if (cmd === 'metrics') assert.match(drawer.innerHTML, /K013/)
    await act('close')
  }
  for (const [key, count] of [['dev', 48], ['holdout', 24], ['all', 72]]) {
    await act('batch/' + key)
    assert.equal(main.innerHTML.match(/class="batch-row"/g).length, count)
  }
})

test('each offline change review resolves task origins and links to its baseline comparison', async () => {
  const html = buildPage()
  const { main, drawer, act, revisions } = page(html, '#moc/supplement')
  assert.match(main.innerHTML, /8\/14/)
  assert.deepEqual(Object.keys(revisions.requests), changeScenarios)
  for (const key of changeScenarios) {
    const report = changeDemo(key)
    assert.deepEqual(revisions.requests[key], report)
    await act('moc/' + key)
    assert.equal(main.innerHTML.match(/class="opinion /g).length, 14)
    assert.doesNotMatch(main.innerHTML, /undefined|<input|<form/)
    for (const task of report.tasks) {
      await act('moc/task:' + task.id)
      assert.ok(drawer.innerHTML.includes(task.digest))
      if (task.opinion) assert.ok(drawer.innerHTML.includes(task.opinion.binding))
    }
    await act('moc/diff')
    assert.ok(main.innerHTML.includes('value="R' + report.before.version + '" selected'))
    assert.ok(main.innerHTML.includes('value="R' + report.after.version + '" selected'))
    await act('page/moc')
  }
  assert.match(page(html, '#moc/constructor').main.innerHTML, /换商申请/)
})

test('offline revision bookmarks use only public fixtures, including the fallback pair', async () => {
  const html = buildPage()
  const { main, drawer, revisions, act } = page(html, '#versions/R1/R2')
  assert.equal(Object.keys(revisions.comparisons).length, 20)
  for (const from of revisionIds) for (const to of revisionIds) {
    if (from !== to) assert.deepEqual(revisions.comparisons[from + '/' + to], compareDemoRevisions(from, to))
  }
  assert.match(main.innerHTML, /T2<\/b> 直接影响/)
  assert.match(main.innerHTML, /T3<\/b> 下游影响/)
  assert.equal(page(html, '#versions/constructor/R9').main.innerHTML, main.innerHTML)
  assert.match(page(html, '#versions/R2/R3').main.innerHTML, /已恢复覆盖 · 4 项/)
  await act('versions/after:missing')
  assert.equal(drawer.open, undefined)
  await act('versions/after:equipment.fit.T2')
  assert.match(drawer.innerHTML, /C2/)
  await act('versions/import')
  assert.match(drawer.innerHTML, /离线版/)
  assert.doesNotMatch(drawer.innerHTML, /type="file"/)
})

test('offline verification page preserves only the 16 fixed exercises and resolves every proof', async () => {
  const { main, header, drawer, act, views } = page(buildPage(), '#verification/V10')
  assert.match(header.innerHTML, /data-act="page\/verification" aria-current="true"/)
  assert.match(main.innerHTML, /data-act="case\/V10" aria-pressed="true"/)
  assert.match(main.innerHTML, /151 g/)
  assert.match(main.innerHTML, /可用 150 g/)
  assert.deepEqual(Object.keys(views), verificationIds)
  for (const id of verificationIds) {
    const r = verificationDemo(id)
    assert.deepEqual(views[id], r)
    await act('case/' + id)
    assert.ok(main.innerHTML.includes('data-act="case/' + id + '" aria-pressed="true"'))
    assert.equal(main.innerHTML.match(/data-act="case\//g).length, 16)
    assert.doesNotMatch(main.innerHTML, /undefined|<input|<textarea|<form|盲评答案|评分/)
    const ids = Array.from(main.innerHTML.matchAll(/data-act="proof\/([^"]+)"/g), m => m[1])
    assert.deepEqual(ids.sort(), r.findings.map(f => f.id).sort())
    const originals = new Map()
    JSON.stringify(r.facts, (_k, v) => { if (v?.ref) originals.set(v.ref, v); return v })
    for (const f of r.findings) {
      await act('proof/' + f.id)
      assert.ok(drawer.innerHTML.includes(f.id + ' · ' + f.reason))
      const rows = Array.from(drawer.innerHTML.matchAll(/<pre>(.*?)<\/pre>/gs), m =>
        JSON.parse(m[1].replaceAll('&quot;', '"')))
      assert.deepEqual(rows, f.refs.map(ref => originals.get(ref)))
    }
  }
})

test('untrusted verification bookmarks and unavailable proof IDs cannot select arbitrary data', async () => {
  const { main, drawer, act } = page(buildPage(), '#verification/constructor')
  assert.match(main.innerHTML, /data-act="case\/V02" aria-pressed="true"/)
  const initial = main.innerHTML
  await act('case/__proto__')
  assert.equal(main.innerHTML, initial)
  await act('proof/missing')
  assert.equal(drawer.open, undefined)
})
