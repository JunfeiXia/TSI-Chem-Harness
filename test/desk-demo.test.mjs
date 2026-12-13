// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { readRevision } from '../src/core/revisions.mjs'
import { changePacket, readChange, submitChange } from '../src/core/change-store.mjs'
import { buildDesk } from '../src/core/desk.mjs'
import { renderDesk } from '../src/workbench/desk.mjs'

test('reproducible seven-dossier exercise creates a protected store and a fresh manual round without overwriting', t => {
  const parent = mkdtempSync(join(tmpdir(), 'tsi-team-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const out = join(parent, 'new team')
  const store = join(out, 'store')
  const script = fileURLToPath(new URL('../tools/evaluation/desk-demo.mjs', import.meta.url))
  const run = () => spawnSync(process.execPath, [script, out], { encoding: 'utf8', windowsHide: true })
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  const { ids, summary, authorized, synthetic } = JSON.parse(result.stdout)
  assert.deepEqual(ids, ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7'])
  assert.equal(authorized, false)
  assert.equal(synthetic, true)
  const desk = buildDesk(store, ids)
  assert.deepEqual(desk.summary, summary)
  assert.deepEqual(summary, { cases: 7, active: 5, stale: 1, closed: 1, todos: 22,
    independent: { completed: 6, disputed: 2, rate: 1 / 3 } })
  assert.deepEqual(desk.cases.map(c => c.stage), ['REVIEW', 'REWORK', 'DISPUTE', 'CLOSED', 'STALE', 'REVIEW', 'READY'])
  assert.equal(desk.cases[5].progress.retained, 8)
  assert.deepEqual(desk.cases[5].history.map(h => h.ref), ['REQ6', 'FIX6'])
  assert.deepEqual(new Set(desk.todos.filter(t => t.role === 'equipment').map(t => t.reviewer)), new Set(['D1', 'D2']))
  const html = readFileSync(join(out, 'desk.html'), 'utf8')
  assert.equal(html, renderDesk(desk))
  assert.match(readFileSync(join(out, 'README.md'), 'utf8'), /V11/)
  assert.equal(readdirSync(join(out, 'forms')).length, 8)
  const first = readChange(store, 'E1')
  assert.deepEqual(first.submitted, [])
  assert.ok(first.tasks.every(t => !t.opinion))
  const scopes = ids.map(id => {
    const { report } = readRevision(store, id, 1)
    assert.equal(report.status, 'REVIEWABLE')
    assert.equal(report.tables.compliance[0].scopeKey, report.scopes.line)
    return report.scopes.line
  })
  assert.equal(new Set(scopes).size, 7)
  assert.equal(readRevision(store, 'E6', 2).status, 'NEEDS_REVIEW')
  assert.equal(readRevision(store, 'E6', 3).status, 'REVIEWABLE')
  assert.throws(() => changePacket(store, 'E5', 'B'))
  const ballot = changePacket(store, 'E1', 'A')
  const page = readFileSync(join(out, 'forms', 'V11.html'), 'utf8')
  assert.ok(page.includes(ballot.code))
  assert.ok(!html.includes(ballot.code))
  const answer = { code: ballot.code, reviewer: 'V11', status: 'REVIEWABLE', refs: ['Z4'] }
  const updated = submitChange(store, 'E1', first.head, { type: 'vote', answer })
  assert.deepEqual(updated.submitted, ['A'])
  const repeat = run()
  assert.equal(repeat.status, 2)
  assert.match(repeat.stderr, /已存在/)
  assert.equal(readChange(store, 'E1').head, updated.head)
  assert.equal(readFileSync(join(out, 'desk.html'), 'utf8'), html)
})
