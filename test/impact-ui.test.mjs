// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { Script } from 'node:vm'
import { impactCaseIds, impactDemo, impactExample } from '../src/impact.mjs'
import { buildPage } from '../src/workbench/page.mjs'

const file = data => new Blob([JSON.stringify(data)])
function page(hash = '#impact', token = '') {
  const html = buildPage(token)
  const nodes = { data: { textContent: html.match(/id="data">([\s\S]*?)<\/script>/)[1] } }
  const listeners = {}, files = [], location = { hash }
  nodes.drawer = { classList: { toggle() {} }, showModal() {}, close() {} }
  const document = {
    getElementById: id => nodes[id] ??= {}, scrollTo() {},
    querySelector: key => key === 'meta[name=tsi-token]' ? { content: token } : null,
    addEventListener: (name, handler) => { (listeners[name] ??= []).push(handler) }
  }
  const code = html.match(/<script>([\s\S]*?)<\/script>/)[1]
  const ui = new Script(code + '\nsaveRevisionFile = save; ({act, loadImpact, isImpactReport, loadProject})')
    .runInNewContext({ document, window: document, location, TextDecoder,
      save: (name, data) => files.push({ name, report: JSON.parse(data) }) })
  return { ...ui, files, location, emit: (name, e) => listeners[name].forEach(fn => fn(e)),
    content: () => nodes.main.innerHTML, drawer: () => nodes.drawer.innerHTML }
}

test('all five bookmarks reproduce both snapshots, six domain deltas and unfiltered impact exports', async () => {
  const { location, emit, content, act, files, isImpactReport } = page()
  for (const id of impactCaseIds) {
    location.hash = '#impact/' + id
    emit('hashchange')
    const r = impactDemo(id)
    assert.equal(isImpactReport(r), true)
    assert.match(content(), /变更影响分析/)
    assert.ok(content().includes(r.digest))
    assert.ok(content().includes('bundle ../impact-demo/store PJ4 ' + r.before.version + ' ' + r.after.version + ' OUT.json'))
    assert.equal(content().match(/data-act="impact\/domain:/g).length, 6)
    for (const side of [r.before, r.after]) {
      for (const hash of [side.hash, side.digest, side.lab.hash, side.dossier.hash]) assert.ok(content().includes(hash))
    }
    for (const [gap, count] of Object.entries(r.gaps)) {
      await act('impact/gap:' + gap)
      assert.ok(content().includes('逐项追溯 · ' + count + ' / ' + r.checks.length))
    }
    await act('export')
    assert.deepEqual(files.at(-1).report, r)
    assert.equal(files.at(-1).name, 'TSI-impact-PJ4-V' + r.before.version + '-V' + r.after.version + '.json')
  }
})

test('project and pilot navigation, changed fields, downstream filters and the previous engineering drawer coexist', async () => {
  const { act, emit, loadProject, content, drawer } = page('#project')
  await loadProject(file(impactExample().view))
  assert.match(content(), /project -- impact STORE PJ4 6 7 impact.json/)
  await act('page/pilot')
  assert.match(content(), /data-act="page\/impact"/)
  await act('page/impact')
  emit('change', { target: { id: 'impact-case', value: 'IMP4' } })
  assert.match(content(), /直接影响[\s\S]*impact\/step:T2[\s\S]*下游影响[\s\S]*impact\/step:T3/)
  assert.doesNotMatch(content(), /impact\/step:T1/)
  emit('change', { target: { id: 'impact-kind', value: 'sources' } })
  assert.match(content(), /来料[\s\S]*X2[\s\S]*供应商/)
  await act('impact/domain:equipment')
  await act('impact/gap:opened')
  await act('impact/disposition:invalidated')
  assert.match(content(), /逐项追溯 · 2 \/ 45/)
  await act('impact/step:T3')
  assert.match(content(), /逐项追溯 · 1 \/ 45/)
  assert.match(content(), /equipment\.fit\.T3 · volume_covered[\s\S]*equipment\.fit\.T3 · scope_changed/)
  await act('impact/clear')
  await act('impact/page:1')
  assert.match(content(), /2 \/ 3/)
  await act('impact/case:IMP5')
  await act('impact/gap:resolved')
  assert.match(content(), /逐项追溯 · 4 \/ 45/)
  await act('page/engineering')
  await act('impact')
  assert.match(drawer(), /范围对照/)
})

test('local impact reports are unverified, escaped, validated before replacement and cleared on pagehide', async () => {
  const { act, loadImpact, isImpactReport, content, files, emit } = page('#impact', 'local')
  const r = impactDemo()
  const probe = '<img src=x onerror="alert(1)">'
  r.changes[0].fields = [probe]
  const c = r.checks.find(c => c.gap === 'opened')
  c.after.reason = c.after.action = c.after.refs[0] = probe
  await loadImpact(file(r))
  assert.match(content(), /本地文件 · 未验证/)
  assert.match(content(), /bundle STORE PJ4 2 3 OUT\.json/)
  assert.doesNotMatch(content(), /<img src=x/)
  assert.ok(content().match(/&lt;img src=x/g).length >= 4)
  for (const invalid of [
    { ...r, authorized: true }, { ...r, synthetic: false }, { ...r, digest: 'bad' },
    { ...r, changes: [{ ...r.changes[0], kind: '__proto__' }] },
    { ...r, directSteps: [probe] }, { ...r, before: r.after },
    { ...r, gaps: { ...r.gaps, opened: 99 } }, { ...r, comparable: false },
    { ...r, evidence: { ...r.evidence, inherited: -1 } },
    { ...r, checks: r.checks.map(row => row === c ? { ...c, before: null, after: null } : row) }
  ]) assert.equal(isImpactReport(invalid), false)
  await loadImpact(file({ ...r, policy: 'other' }))
  assert.match(content(), /打开失败/)
  await act('export')
  assert.deepEqual(files[0].report, r)
  emit('pagehide')
  assert.doesNotMatch(content(), /未验证|打开失败|onerror/)
})

test('unmatched prior gaps stay distinct from resolutions, and navigation cancels pending reads', async () => {
  const { act, content, loadImpact, location, emit } = page()
  const r = impactDemo('IMP2')
  const old = r.checks.find(c => c.gap === 'resolved')
  const next = r.checks.find(c => c.gap === 'opened')
  r.comparable = false
  r.checks = [
    { ...old, id: 'before.' + old.id, after: null, gap: 'removed', disposition: 'recheck' },
    { ...next, id: 'after.' + next.id, before: null, gap: 'opened', disposition: 'invalidated' }
  ]
  r.gaps = { opened: 1, persistent: 0, removed: 1, resolved: 0, clear: 0 }
  r.evidence = { inherited: 0, refreshed: 0, invalidated: 1, recheck: 1 }
  await loadImpact(file(r))
  assert.match(content(), /两版范围不再可比/)
  await act('impact/gap:removed')
  assert.match(content(), /此版本无对应检查/)
  assert.match(content(), /逐项追溯 · 1 \/ 2/)
  await act('impact/gap:resolved')
  assert.match(content(), /没有符合当前筛选/)
  location.hash = '#impact/IMP4'
  emit('hashchange')
  assert.doesNotMatch(content(), /未验证|两版范围不再可比/)
  let finish
  const pending = loadImpact({ size: 1, arrayBuffer: () => new Promise(resolve => { finish = resolve }) })
  await act('page/pilot')
  await act('page/impact')
  finish(await file(r).arrayBuffer())
  await pending
  assert.doesNotMatch(content(), /未验证|打开失败/)
})
