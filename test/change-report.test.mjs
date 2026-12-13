// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { demoTeam, exerciseChanges } from '../src/change.mjs'
import { demoInput } from '../src/dossier.mjs'
import { changePacket, readChange, submitChange } from '../src/core/change-store.mjs'
import { appendRevision } from '../src/core/revisions.mjs'
import { renderChangeReport } from '../src/workbench/change-report.mjs'

function archive(t) {
  const root = mkdtempSync(join(tmpdir(), 'tsi-coordinator-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let version = null
  let head = null
  return {
    read: () => readChange(root, 'E1'),
    save(id) {
      version = appendRevision(root, demoInput(id), version).revision.hash
      return version
    },
    send(action) {
      const result = submitChange(root, 'E1', head, action)
      head = result.head
      return result
    },
    sheet: seat => changePacket(root, 'E1', seat),
    key: () => JSON.parse(readFileSync(join(root, 'changes-E1', '00000001.json'), 'utf8')).secret,
  }
}

test('the coordinator can trace both requests, inherited opinions, disputes, receipts and stale targets', t => {
  const store = archive(t)
  const snapshots = {}
  const codes = []
  exerciseChanges({
    save(id) {
      const hash = store.save(id)
      if (id === 'R4') snapshots.stale = store.read()
      return hash
    },
    sheet(seat) {
      const sheet = store.sheet(seat)
      codes.push(sheet.code)
      return sheet
    },
    send: store.send,
    capture(name, value) { snapshots[name] = value },
  })
  const html = {}
  for (const [key, report] of Object.entries(snapshots)) {
    const original = structuredClone(report)
    const page = html[key] = renderChangeReport(report)
    assert.deepEqual(report, original)
    assert.match(page, /虚构演练，不能作为真人意见或授权依据/)
    assert.match(page, /不构成试验、设备使用或生产授权/)
    for (const value of [report.before.hash, report.after.hash, report.binding, report.head, report.latest,
      report.requestRef, report.stage, ...report.unresolved]) assert.ok(page.includes(value))
    for (const entry of report.audit) {
      assert.ok(page.includes(entry.recordedAt.replace('T', ' ').replace(/Z$/, '')))
      if (entry.ref) assert.ok(page.includes(entry.ref))
    }
    for (const value of [...codes, store.key(), demoTeam.A, demoTeam.B, demoTeam.C]) {
      assert.ok(!page.includes(value))
    }
    assert.doesNotMatch(page, /<script|<[^>]+(?: src=| href=| on\w+=)|unsafe-inline|fetch\(/i)
    assert.match(page, /default-src 'none'/)
    const css = page.match(/<style>([\s\S]*?)<\/style>/)[1]
    assert.match(css, /@media print/)
    assert.match(css, /@media screen/)
    assert.ok(page.includes("style-src 'sha256-" + createHash('sha256').update(css).digest('base64') + "'"))
  }
  assert.match(html.supplement, /沿用<small>上轮 <code>OP1<\/code>/)
  assert.match(html.supplement, /R2 · <code>OP1<\/code>/)
  assert.match(html.dispute, /存在分歧 · 待仲裁/)
  assert.match(html.closed, /已关闭 · CLOSED/)
  assert.match(html.closed, /已仲裁 · 可提审/)
  assert.match(html.closed, /END1/)
  assert.doesNotMatch(html.closed, /目标版本已过期/)
  assert.match(html.stale, /目标版本已过期/)
  assert.match(html.stale, /已关闭 · CLOSED/)
  assert.match(html.line, /balance\.allocation\.B1/)
  assert.match(html.line, /FIX1/)
  assert.match(html.line, /FIX2/)
  assert.match(html.line, /M1/)
  assert.match(html.line, /M2/)
  assert.equal(html.line, renderChangeReport(store.read()))
})

test('one submitted seat exposes only progress, even if unapproved fields are attached to the report', t => {
  const store = archive(t)
  store.send({ type: 'open', id: 'M1', requestRef: 'REQ1', from: store.save('R1'), to: store.save('R2'),
    reason: 'SUPPLIER', team: demoTeam })
  const answer = { reviewer: demoTeam.A, code: store.sheet('A').code, status: 'CONFLICT', refs: ['N5'] }
  store.send({ type: 'vote', answer })
  const report = store.read()
  const unmodified = renderChangeReport(report)
  assert.match(unmodified, /待收齐/)
  assert.match(unmodified, /席位 A/)
  assert.doesNotMatch(unmodified, /有冲突|CONFLICT|V11|N5/)
  const partial = [{ seat: 'A', ...answer }]
  Object.assign(report, { secret: store.key(), decisions: partial, votes: { A: answer }, verdict: 'CONFLICT' })
  Object.assign(report.audit.at(-1), { answer, decisions: partial, code: answer.code, secret: report.secret })
  assert.equal(renderChangeReport(report), unmodified)
  report.id = '</h1><script>alert(1)</script>'
  report.audit[0].ref = '<img src="malicious">'
  const page = renderChangeReport(report)
  assert.match(page, /&lt;script&gt;/)
  assert.match(page, /&lt;img src=&quot;malicious&quot;&gt;/)
  assert.doesNotMatch(page, /<script|<img/)
  assert.throws(() => renderChangeReport({ ...report, authorized: true }), TypeError)
  assert.throws(() => renderChangeReport({ ...report, audit: [] }), TypeError)
})
