// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { appendRevision, compareRevisions, diffDossiers } from '../src/core/revisions.mjs'
import { reviewDossier } from '../src/intake.mjs'
import example from '../src/providers/dossier-example.json' with { type: 'json' }
import schema from '../src/providers/intake.json' with { type: 'json' }
import { renderRevisionDiff } from '../src/workbench/revision-report.mjs'

test('offline comparison includes both hashes, changed fields, affected branches and persistent gaps', t => {
  const store = mkdtempSync(join(tmpdir(), 'tsi-html-'))
  t.after(() => rmSync(store, { recursive: true, force: true }))
  const start = structuredClone(example)
  start.tables.inspections[0].state = 'pending'
  const a = appendRevision(store, start, null).revision
  const next = structuredClone(start)
  next.tables.sources[1].supplier = 'V3'
  const b = appendRevision(store, next, a.hash).revision
  const diff = compareRevisions(store, 'E1', 1, 2)
  const html = renderRevisionDiff(diff)
  assert.equal(renderRevisionDiff(diff), html)
  assert.match(html, /虚构演练/)
  assert.match(html, /版本 1/)
  assert.match(html, /版本 2/)
  assert.match(html, /直接影响<\/b><code>T2/)
  assert.match(html, /下游影响<\/b><code>T3/)
  assert.match(html, /全线范围或检查<\/b>有变化/)
  for (const token of ['供应商', 'V1', 'V3', 'X2', 'equipment.inspection.T1', 'supply.qualification.X2',
    '已解除的检查项', '5 项', a.hash, b.hash, a.digest, b.digest, a.report.scopes.line, b.report.scopes.line]) {
    assert.ok(html.includes(token), token)
  }
  const reversed = renderRevisionDiff(compareRevisions(store, 'E1', 2, 1))
  assert.match(reversed, /已解除<br><strong>4 项/)
  assert.match(reversed, /未解除<br><strong>1 项/)
  const same = renderRevisionDiff(compareRevisions(store, 'E1', 1, 1))
  assert.match(same, /原件变化<br><strong>0 条/)
  assert.match(same, /未解除<br><strong>1 项/)
})

test('row additions and deletions show all changed fields and never count a dropped check as resolved', () => {
  const before = structuredClone(example)
  before.tables.uses.push({ ...before.tables.uses[0], ref: 'N8', amount: '1', low: '6', high: '7' })
  before.tables.uses[0].amount = '59'
  const after = structuredClone(example)
  after.tables.compliance.push({ ...after.tables.compliance[0], ref: 'J2', state: 'pending' })
  const diff = diffDossiers(reviewDossier(before), reviewDossier(after))
  const html = renderRevisionDiff(diff)
  for (const change of diff.changes) {
    const sheet = schema.sheets.find(s => s.key === change.table)
    assert.ok(html.includes(sheet.title))
    for (const field of change.fields) {
      assert.ok(html.includes(sheet.columns.find(c => c.key === field.key).title))
      for (const value of [field.before, field.after]) {
        if (value !== null) assert.ok(html.includes('<code>' + value + '</code>'))
      }
    }
  }
  assert.match(html, /删除/)
  assert.match(html, /新增/)
  assert.match(html, /其他检查项变化[\s\S]*impurity.N8[\s\S]*已移除/)
  assert.doesNotMatch(html.split('<h2>其他检查项变化')[0], /impurity.N8/)
})

test('the print view escapes every record and limits the CSP to its inline style', () => {
  const source = reviewDossier(example)
  const change = structuredClone(example)
  change.tables.compliance[0].state = 'rejected'
  const diff = diffDossiers(source, reviewDossier(change))
  const body = '</td><script>alert(1)</script><img src="https://example.invalid">'
  diff.dossierId = body
  diff.after.engine = body
  diff.unresolved[0].refs.push(body)
  diff.changes[0].fields[0].after = body
  diff.changes[0].ref = body
  diff.synthetic = false
  const html = renderRevisionDiff(diff)
  assert.match(html, /脱敏资料/)
  assert.match(html, /&lt;script&gt;/)
  assert.doesNotMatch(html, /<script|<img|<link|<iframe|<a\b|\son\w+=|unsafe-inline/i)
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1]
  assert.match(css, /@media print/)
  const hash = createHash('sha256').update(css).digest('base64')
  assert.ok(html.includes(`default-src 'none'; style-src 'sha256-${hash}'`))
  assert.throws(() => renderRevisionDiff({ ...diff, authorized: true }), TypeError)
  assert.throws(() => renderRevisionDiff({ ...diff, contract: 'unknown' }), TypeError)
})
