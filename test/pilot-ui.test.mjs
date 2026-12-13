// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { Script } from 'node:vm'
import { pilotCaseIds, pilotDemo, pilotExample } from '../src/pilot.mjs'
import { buildPage } from '../src/workbench/page.mjs'

const file = data => new Blob([JSON.stringify(data)])
function page(hash = '#pilot', token = '') {
  const html = buildPage(token)
  const nodes = { data: { textContent: html.match(/id="data">([\s\S]*?)<\/script>/)[1] } }
  const listeners = {}, files = [], location = { hash }
  const document = {
    getElementById: id => nodes[id] ??= {}, scrollTo() {},
    querySelector: key => key === 'meta[name=tsi-token]' ? { content: token } : null,
    addEventListener: (name, handler) => { (listeners[name] ??= []).push(handler) }
  }
  const code = html.match(/<script>([\s\S]*?)<\/script>/)[1]
  const ui = new Script(code + '\nsaveRevisionFile = save; ({act, loadPilot, isPilotReport, loadProject})')
    .runInNewContext({ document, window: document, location, TextDecoder,
      save: (name, data) => files.push({ name, report: JSON.parse(data) }) })
  return { ...ui, files, location, emit: (name, event) => listeners[name].forEach(fn => fn(event)), content: () => nodes.main.innerHTML }
}

test('pilot bookmarks use the same six-domain public reports and export the full report regardless of filters', async () => {
  for (const id of pilotCaseIds) {
    const { act, isPilotReport, content, files } = page('#pilot/' + id)
    const report = pilotDemo(id)
    assert.equal(isPilotReport(report), true)
    assert.match(content(), /中试工程联审/)
    assert.match(content(), new RegExp('项目快照 V' + report.snapshot.version))
    assert.ok(content().includes(report.digest))
    for (const key of Object.keys(report.domains)) {
      await act('pilot/domain:' + key)
      const rows = report.findings.filter(f => f.domain === key)
      assert.equal(content().match(/data-act="pilot\/row:/g)?.length, rows.length)
      for (const f of rows) {
        await act('pilot/row:' + report.findings.indexOf(f))
        const detail = content().split('id="pilot-detail"')[1]
        assert.ok(detail.includes(f.id))
        assert.ok(detail.includes(f.action))
        assert.ok(detail.includes(f.refs.join('、')))
      }
    }
    await act('pilot/filter:blocks')
    await act('export')
    assert.equal(files[0].name, 'TSI-pilot-' + report.projectId + '-' + report.request.id + '.json')
    assert.deepEqual(files[0].report, report)
  }
})

test('project timelines point to the bound pilot review, including changes from lab to pilot', async () => {
  const { act, loadProject, emit, content } = page('#project')
  await loadProject(file(pilotExample().view))
  assert.match(content(), /project -- review STORE PJ4 4 pilot\.json/)
  assert.match(content(), /中试排程/)
  emit('change', { target: { id: 'project-version', value: '1' } })
  assert.match(content(), /中试联审/)
  assert.match(content(), /project -- review STORE PJ4 2 pilot\.json/)
  assert.match(content(), /data-act="page\/pilot"/)
  await act('page/pilot')
  assert.match(content(), /小试工序 → 档案工序/)
  assert.match(content(), /设备 A1/)
  await act('pilot/filter:pending')
  assert.match(content(), /没有匹配/)
  emit('change', { target: { id: 'pilot-case', value: 'PIL2' } })
  await act('pilot/domain:compliance')
  assert.match(content(), /仅回执/)
  await act('pilot/case:PIL3')
  await act('pilot/filter:blocks')
  assert.equal(content().match(/data-act="pilot\/row:/g).length, 4)
  await act('pilot/domain:schedule')
  assert.match(content(), /峰值 5 \/ 4，时隙 3/)
  assert.match(content(), /预留 RS1/)
  await act('pilot/domain:quality')
  assert.match(content(), /LB22/)
  assert.match(content(), /81 – 83 %/)
})

test('local files in server mode are read-only and unverified, escape nested fields and reject malformed input', async () => {
  const { act, loadPilot, content, files } = page('#pilot', 'local')
  const r = pilotDemo()
  const probe = '<img src=x onerror="alert(1)">'
  r.project.name = r.findings[0].action = r.findings[0].reason = probe
  r.findings[0].refs.push(probe)
  await loadPilot(file(r))
  assert.match(content(), /本地文件 · 未验证/)
  assert.doesNotMatch(content(), /<img src=x/)
  assert.ok(content().match(/&lt;img src=x/g).length >= 4)
  for (const invalid of [
    { ...r, authorized: true }, { ...r, synthetic: false }, { ...r, projectId: 'PJ89' },
    { ...r, dossier: { ...r.dossier, hash: 'a'.repeat(64) } },
    { ...r, plan: { ...r.plan, slots: 0 } },
    { ...r, mapping: [{ ...r.mapping[0], ports: [probe] }] },
    { ...r, domains: { ...r.domains, equipment: '__proto__' } },
    { ...r, findings: [{ ...r.findings[0], domain: '__proto__' }] },
    { ...r, request: { ...r.request, stage: 'lab' } }
  ]) {
    await loadPilot(file(invalid))
    assert.match(content(), /打开失败/)
  }
  let read = false
  await loadPilot({ size: 4 * 1024 * 1024 + 1, arrayBuffer: () => { read = true } })
  assert.equal(read, false)
  assert.match(content(), /打开失败/)
  await act('export')
  assert.deepEqual(files[0].report, r)
  await act('pilot/reset')
  assert.doesNotMatch(content(), /未验证|打开失败|onerror/)
})

test('missing materials can be inspected, leaving the page or changing the hash clears local reports and pending reads', async () => {
  const { act, loadPilot, emit, content, location } = page()
  const r = { ...pilotDemo(), plan: null, quality: null, compliance: [], mapping: [] }
  await loadPilot(file(r))
  assert.match(content(), /无工序映射/)
  await act('pilot/domain:schedule')
  assert.match(content(), /未提供排程/)
  await act('pilot/domain:quality')
  assert.match(content(), /未提供质量/)
  await act('pilot/domain:compliance')
  assert.equal(content().match(/无记录/g).length, 5)
  emit('pagehide')
  assert.doesNotMatch(content(), /未验证/)
  await loadPilot(file(r))
  location.hash = '#pilot/PIL2'
  emit('hashchange')
  assert.doesNotMatch(content(), /未验证/)
  assert.match(content(), /项目快照 V3/)
  let finish
  const pending = loadPilot({ size: 1, arrayBuffer: () => new Promise(resolve => { finish = resolve }) })
  await act('page/project')
  await act('page/pilot')
  finish(await file(r).arrayBuffer())
  await pending
  assert.doesNotMatch(content(), /未验证|打开失败/)
})
