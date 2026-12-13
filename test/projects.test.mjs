// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import template from '../templates/project.json' with { type: 'json' }
import { appendProject, appendRevision, compareProjectSnapshots, listProjects, projectDemo,
  projectRequests, projectView, readProject } from '../src/index.mjs'
import { demoInput } from '../src/dossier.mjs'
import { projectExample } from '../src/project.mjs'
import { fingerprint } from '../src/core/transfer.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tsi-project-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'store')
}
const clone = () => structuredClone(template)
const manage = state => ({ ...clone(), project: { ...template.project, state }, request: null, sources: [], activities: [] })
const cli = (...args) => JSON.parse(execFileSync(process.execPath,
  [fileURLToPath(new URL('../src/project-cli.mjs', import.meta.url)), ...args], { encoding: 'utf8', stdio: 'pipe' }))
const flags = obj => {
  assert.equal(obj.authorized, false)
  assert.equal(obj.humanEvaluation, null)
  assert.equal(obj.simulatedReview, null)
}
const put = (root, value, head = null) => appendProject(root, value, head?.hash ?? null).snapshot

test('project creation, exact identities, optimistic parent, pause, resume and terminal archive', t => {
  const root = fixture(t)
  assert.deepEqual(listProjects(root), [])
  assert.throws(() => appendProject(root, template))
  assert.throws(() => put(root, manage('paused')))
  assert.equal(existsSync(root), false)
  const p1 = put(root, manage('active'))
  const p2 = put(root, template, p1)
  assert.throws(() => put(root, template, p1))
  assert.throws(() => put(root, { ...template, project: { ...template.project, owner: 'O3' } }, p2))
  const p3 = put(root, manage('paused'), p2)
  assert.throws(() => put(root, template, p3))
  const p4 = put(root, manage('active'), p3)
  const p5 = put(root, template, p4)
  const p6 = put(root, manage('archived'), p5)
  assert.throws(() => put(root, manage('active'), p6))
  assert.equal(p2.digest, p5.digest)
  assert.notEqual(p2.hash, p5.hash)
  const another = clone()
  another.project.id = 'PJ1'
  assert.throws(() => put(root, another, p6))
  put(root, another)
  assert.deepEqual(listProjects(root).map(p => p.projectId), ['PJ1', 'PJ2'])
  const summary = projectRequests(root, 'PJ2')
  flags(summary)
  assert.equal(summary.project.state, 'archived')
  assert.deepEqual(summary.requests[0].versions, [2, 5])
  assert.equal(summary.requests[0].hash, p5.hash)
  assert.equal(readProject(root, 'PJ2', 2).hash, p2.hash)
  assert.throws(() => readProject(root, '../PJ2'))
  assert.throws(() => readProject(root, 'PJ2', 0))
  assert.throws(() => readProject(root, 'PJ2', 7))
})

test('normalize order and decimal precision, keep the full source only in local snapshots', t => {
  const root = fixture(t)
  const v = clone()
  v.sources.push({ ...v.sources[0], id: 'SR2', uses: ['results', 'design'] })
  v.activities[0].sources.push('SR2')
  v.activities.push({ ...v.activities[0], id: 'AC2', sources: ['SR1'] })
  const first = put(root, v)
  v.sources[1].uses.reverse()
  v.sources.reverse()
  v.activities[0].sources.reverse()
  v.activities.reverse()
  v.request.scale.amount = '20.000000'
  assert.deepEqual(appendProject(root, Object.fromEntries(Object.entries(v).reverse()), first.hash),
    { created: false, snapshot: first })
  v.sources[1].content = '修改'
  assert.throws(() => put(root, v, first))
  const { hash, ...body } = readProject(root, 'PJ2')
  assert.equal(hash, fingerprint(body))
  assert.equal(body.input.sources[0].content, template.sources[0].content)
  const view = projectView(root, 'PJ2')
  for (const entry of [body, view, ...view.snapshots]) flags(entry)
  assert.equal(view.snapshots[0].sources[0].digest, fingerprint(template.sources[0].content))
  assert.equal(JSON.stringify(view).includes(template.sources[0].content), false)
})

test('closed project schema rejects incompatible phases, ambiguous dates, invalid batches and unsafe fields', t => {
  const root = fixture(t)
  let accessed = false
  for (const edit of [
    v => { v.synthetic = false }, v => { v.authorized = true }, v => { v.simulatedReview = {} },
    v => { v.project.id = '../P1' }, v => { v.project.purpose = 'unknown' },
    v => { v.request.asOf = '2026-02-29' }, v => { v.request.end = '2025-12-31' },
    v => { v.request.scale.amount = '0.00' }, v => { v.request.scale.amount = 20 },
    v => { v.request.routeVersion = '1' }, v => { v.request.operator = null },
    v => { v.activities[0].on = '2026-10-16' }, v => { v.activities[0].outcome = 'observed' },
    v => { v.activities[0].batch = 'B1' }, v => { v.activities[0].step = 'T2' },
    v => { Object.assign(v.activities[0], { phase: 'results', outcome: 'failed' }) },
    v => { v.activities[0].sources.push('SR1') }, v => { v.activities[0].sources = [] },
    v => { v.activities[0].sources = ['SR3'] }, v => { v.sources.push({ ...v.sources[0], id: 'SR2' }) },
    v => { v.sources[0].uses = ['design', 'design'] }, v => { v.sources[0].until = '2025-01-01' },
    v => { v.sources[0].content = 'a'.repeat(4097) }, v => { v.sources.length = 2 },
    v => { v.sources.push(v.sources[0]) }, v => { v.request = null },
    v => { Object.defineProperty(v.project, 'name', { get() { accessed = true } }) },
    v => { v.request = new Proxy(v.request, { ownKeys() { accessed = true } }) },
    v => { Object.defineProperty(v.activities, '0', { get() { accessed = true } }) }
  ]) {
    const value = clone()
    edit(value)
    assert.throws(() => put(root, value), TypeError, String(edit))
  }
  assert.equal(accessed, false)
  assert.equal(existsSync(root), false)
})

test('fixed dossier version must match scope and step, replay stays independent of the external store', t => {
  const root = fixture(t)
  const v = projectExample().records[0].input
  const { revision } = appendRevision(root, demoInput('R1'), null)
  appendRevision(root, demoInput('R2'), revision.hash)
  v.request.dossier.hash = revision.hash
  for (const edit of [
    x => { x.request.site = 'S2' }, x => { x.request.line = 'L2' },
    x => { x.request.start = '2026-10-31' }, x => { x.request.process = 'P2' },
    x => { x.request.dossier.version = 2 }, x => { x.request.dossier.hash = 'f'.repeat(64) },
    x => { x.activities[1].step = 'T9' }
  ]) {
    const changed = structuredClone(v)
    edit(changed)
    assert.throws(() => put(root, changed))
  }
  const snapshot = put(root, v)
  assert.deepEqual(snapshot.revision, revision)
  renameSync(join(root, 'dossier-E1'), join(root, 'unavailable'))
  assert.deepEqual(readProject(root, 'PJ1'), snapshot)
  assert.equal(projectView(root, 'PJ1').snapshots[0].dossierStatus, revision.status)
})

test('keep findings separate for timing, permitted purpose and irreversible withdrawal', t => {
  const root = fixture(t)
  const v = clone()
  const s = v.sources[0]
  s.from = s.until = v.request.asOf
  s.withdrawnOn = '2026-10-16'
  s.uses = ['plan']
  const first = put(root, v)
  assert.deepEqual(first.gaps.map(g => g.reason), ['use_not_allowed'])
  v.request.asOf = s.withdrawnOn
  const next = put(root, v, first)
  assert.deepEqual(next.gaps.map(g => g.reason), ['use_not_allowed', 'out_of_window', 'withdrawn'])
  assert.deepEqual(readProject(root, 'PJ2', 1).gaps, first.gaps)
  s.withdrawnOn = null
  assert.throws(() => put(root, v, next))
  s.version++
  assert.throws(() => put(root, v, next))
  v.request.id = 'RQ2'
  assert.throws(() => put(root, v, next))
  v.activities[0].id = 'AC2'
  const third = put(root, v, next)
  assert.equal(third.version, 3)
  assert.throws(() => put(root, { ...v, request: { ...v.request, asOf: '2026-10-15' } }, third))
})

test('interleaved requests cannot erase, rewrite or rebind an earlier failed batch', t => {
  const root = fixture(t)
  const v = clone()
  Object.assign(v.activities[0], { phase: 'results', outcome: 'failed', batch: 'B1' })
  v.sources[0].uses = ['results']
  const first = put(root, v)
  const other = { ...v, request: { ...v.request, id: 'RQ2', stage: 'pilot' }, activities: [], sources: [] }
  const second = put(root, other, first)
  assert.throws(() => put(root, { ...v, activities: [], sources: [] }, second))
  assert.throws(() => put(root, { ...v, request: { ...v.request, spec: 'Q9' } }, second))
  const changed = structuredClone(v)
  changed.activities[0].outcome = 'observed'
  assert.throws(() => put(root, changed, second))
  v.activities.push({ ...v.activities[0], id: 'AC2', batch: 'B2', outcome: 'inconclusive' })
  const third = put(root, v, second)
  const result = compareProjectSnapshots(root, 'PJ2', 1, third.version)
  flags(result)
  assert.deepEqual(result.activities, { added: ['AC2'], removed: [], changed: [] })
  assert.deepEqual(projectRequests(root, 'PJ2').requests[0].failed, ['AC1'])
})

test('check the entire snapshot chain, including parent hashes and recomputed facts', t => {
  const root = fixture(t)
  const first = put(root, manage('active'))
  const next = put(root, template, first)
  const file = join(root, 'project-PJ2', '00000002.json')
  for (const edit of [
    s => { s.input.project.id = 'PJ3' }, s => { s.parent = 'a'.repeat(64) },
    s => { s.gaps.push({ source: 'SR1', activity: 'AC1', reason: 'withdrawn' }) },
    s => { s.authorized = true }, s => { s.policy = 'other' }, s => { s.humanEvaluation = 0 }
  ]) {
    const { hash, ...body } = structuredClone(next)
    edit(body)
    writeFileSync(file, JSON.stringify({ ...body, hash: fingerprint(body) }) + '\n')
    assert.throws(() => readProject(root, 'PJ2', 1), /快照链/)
  }
  renameSync(file, join(root, 'project-PJ2', '00000003.json'))
  assert.throws(() => listProjects(root), /快照链/)
})

test('CLI demo, local draft, update, history, comparison and view roundtrip agree with public snapshots', t => {
  const dir = fixture(t)
  const root = join(dir, 'store')
  const receipts = cli('demo', dir)
  const view = projectDemo()
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'view.json'))), view)
  assert.deepEqual(cli('view', root, 'PJ1'), view)
  cli('view', root, 'PJ1', join(root, 'project-view.json'))
  assert.equal(listProjects(root).length, 1)
  assert.throws(() => cli('draft', root, 'PJ1', join(root, 'project-PJ1', 'draft.json')), /版本链目录/)
  assert.throws(() => cli('view', root, 'PJ1', join(root, 'dossier-E1', 'view.json')), /版本链目录/)
  assert.throws(() => put(join(root, 'project-PJ1'), template), /版本链目录/)
  assert.throws(() => put(join(root, 'dossier-E1', 'store'), template), /版本链目录/)
  assert.throws(() => cli('demo', dir))
  assert.throws(() => cli('view', root, 'PJ1', join(dir, 'view.json')))
  const v3 = receipts[2].hash
  assert.equal(cli('show', root, 'PJ1', '2').hash, receipts[1].hash)
  assert.deepEqual(cli('requests', root, 'PJ1').requests[1].versions, [2, 3])
  assert.ok(cli('diff', root, 'PJ1', '1', '2').changes.includes('request.line'))
  const draft = join(dir, 'draft.json')
  assert.equal(cli('draft', root, 'PJ1', draft).hash, v3)
  assert.equal(cli('save', root, draft, v3).created, false)
  writeFileSync(draft, readFileSync(draft, 'utf8').replace('"routeVersion": 1', '"routeVersion": 1.00000000000000001'))
  assert.throws(() => cli('save', root, draft, v3))
  writeFileSync(draft, '{"synthetic":true,"synthetic":false}')
  assert.throws(() => cli('save', root, draft, v3), /重复字段/)
  assert.equal(cli('state', root, 'PJ1', 'paused', v3).version, 4)
  assert.equal(cli('list', root)[0].project.state, 'paused')
  assert.throws(() => cli('state', root, 'PJ1', 'active', v3))
})
