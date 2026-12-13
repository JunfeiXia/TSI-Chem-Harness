// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as replay from 'tsi-chem-harness/replay'
import { appendProject, appendRevision, auditProjectStore, buildTransferPackage,
  comparePilotReviews, pilotScopeKey, projectReports, projectView, readLabHandoff, readPilotReview,
  verifyTransferPackage } from 'tsi-chem-harness/core'
import { pilotExample } from '../src/pilot.mjs'

const run = (...args) => JSON.parse(execFileSync(process.execPath,
  [fileURLToPath(new URL('../src/project-cli.mjs', import.meta.url)), ...args], { stdio: 'pipe' }))
const get = path => JSON.parse(readFileSync(path, 'utf8'))
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tsi-p5-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function exercise(root, noPlan = false) {
  const [lab, lineA, lineB] = pilotExample().records
  const input = structuredClone(lab.input)
  const id = input.project.id = 'PJ91'
  const idea = { contract: 'tsi.project/1', synthetic: true, project: input.project,
    request: { ...input.request, id: 'RQ91', stage: 'route', asOf: '2026-11-01' },
    sources: [{ id: 'SR91', version: 1, locator: '虚构材料', kind: 'literature', content: '虚构路线假设',
      from: '2026-01-01', until: '2026-12-31', withdrawnOn: null, uses: ['design'] }],
    activities: [{ id: 'AC91', phase: 'design', step: null, batch: null, note: '待验证',
      on: '2026-11-01', sources: ['SR91'], outcome: 'hypothesis' }] }
  const first = appendProject(root, idea, null).snapshot
  input.lab.measurements.at(-1).methodVersion++
  const experiment = appendProject(root, input, first.hash).snapshot
  let parent = experiment.hash, previous = null
  for (const [i, line] of [lineA, lineB, lineB, lineB].entries()) {
    const tables = structuredClone(line.revision.report.tables)
    const check = tables.inspections[1]
    check.state = i === 2 ? 'withdrawn' : 'verified'
    if (i === 3) check.ref = 'D91'
    const { revision } = appendRevision(root, { contract: 'tsi.intake/1', tables }, previous)
    previous = revision.hash
    const next = structuredClone(line.input)
    next.project = input.project
    next.request.id = 'RQ' + (92 + i)
    next.request.dossier = { id: revision.dossierId, hash: revision.hash, version: revision.version }
    const { pilot } = next
    pilot.lab = { version: experiment.version, hash: experiment.hash }
    const scope = pilotScopeKey(next)
    for (const row of [pilot.plan, pilot.quality, ...pilot.compliance]) {
      row.scope = scope
      if (row.state) row.state = 'verified'
    }
    if (noPlan && (i === 1 || i === 2)) pilot.plan = null
    parent = appendProject(root, next, parent).snapshot.hash
  }
  return id
}

test('end-to-end: new proposal, method discrepancy, line change, withdrawal, recheck and detached replay', t => {
  const dir = temp(t)
  const root = join(dir, 'store'), id = exercise(root)
  const view = projectView(root, id)
  assert.equal(view.snapshots[0].sources[0].kind, 'literature')
  assert.equal(view.snapshots.length, 6)
  const group = projectReports(root, id, 5, 6)
  assert.deepEqual(group.project, view)
  assert.deepEqual(group.lab, readLabHandoff(root, id, 2))
  assert.deepEqual(group.pilot, readPilotReview(root, id, 6))
  assert.deepEqual(group.impact, comparePilotReviews(root, id, 5, 6))
  assert.equal(group.lab.comparison.count, 2)
  assert.ok(group.lab.batches.at(-1).reasons.includes('method_version_mismatch'))
  assert.equal(group.pilot.status, 'NEEDS_REVIEW')
  assert.equal(group.pilot.domains.equipment, 'REVIEWABLE')
  assert.equal(group.impact.gaps.resolved, 1)
  assert.equal(group.impact.gaps.persistent, 1)
  const pack = buildTransferPackage(root, id, 3, 6)
  assert.equal(pack.timeline[1].gaps.opened, 1)
  assert.equal(pack.timeline[2].gaps.resolved, 1)
  assert.equal(pack.manifest[0].sources[0].id, 'SR91')
  assert.equal(readPilotReview(root, id, 3).request.line, 'L1')
  assert.equal(group.pilot.request.line, 'L2')
  const exported = JSON.stringify(pack)
  const pinned = pack.digest
  rmSync(root, { recursive: true })
  assert.deepEqual(Object.keys(replay), ['verifyTransferPackage'])
  assert.equal(replay.verifyTransferPackage, verifyTransferPackage)
  const verified = replay.verifyTransferPackage(JSON.parse(exported), pinned)
  assert.equal(verified.pinned, true)
  assert.throws(() => replay.verifyTransferPackage(pack, 'f'.repeat(64)))
  pack.history[0].input.sources[0].content = 'changed'
  assert.throws(() => replay.verifyTransferPackage(pack))
  for (const record of [...Object.values(group), verified]) {
    assert.equal(record.authorized, false)
    assert.equal(record.humanEvaluation, null)
    assert.equal(record.simulatedReview, null)
  }
})

test('linked export selects an earlier pair with no later snapshots and never mixes or overwrites groups', t => {
  const dir = temp(t), demo = join(dir, 'demo'), out = join(dir, 'reports')
  run('impact-demo', demo)
  const root = join(demo, 'store')
  const receipt = run('reports', root, 'PJ4', '5', '6', out)
  assert.deepEqual(receipt.files.slice().sort(), readdirSync(out).sort())
  const group = projectReports(root, 'PJ4', 5, 6)
  for (const [key, value] of Object.entries(group)) assert.deepEqual(get(join(out, key + '.json')), value)
  assert.equal(group.project.snapshots.length, 6)
  assert.equal(group.project.snapshots.at(-1).hash, group.impact.after.hash)
  assert.equal(group.pilot.digest, group.impact.after.digest)
  assert.equal(group.lab.snapshot.hash, group.pilot.lab.hash)
  assert.equal(group.lab.digest, group.pilot.lab.digest)
  assert.throws(() => run('reports', root, 'PJ4', '6', '7', out))
  assert.throws(() => run('reports', root, 'PJ4', '5', '6', join(root, 'project-PJ4', 'bad')))
  for (const range of [[1, 2], [6, 6], [7, 4], [2, 8]]) {
    assert.throws(() => projectReports(root, 'PJ4', ...range))
  }
  assert.equal(get(join(out, 'pilot.json')).snapshot.version, 6)
  writeFileSync(join(root, 'project-PJ4', '00000007.json'), '{}')
  assert.throws(() => projectReports(root, 'PJ4', 5, 6))
  assert.throws(() => auditProjectStore(root, 'PJ4'))
})

test('storage audit distinguishes complete, detached, broken and conflicting archives', t => {
  const dir = temp(t), demo = join(dir, 'demo'), copy = join(dir, 'copy')
  run('impact-demo', demo)
  const root = join(demo, 'store'), project = join(root, 'project-PJ4')
  const result = run('audit', root, 'PJ4')
  assert.equal(result.status, 'COMPLETE')
  assert.equal(result.distinctRevisions, 6)
  assert.equal(result.matched, 6)
  assert.equal(result.missing, 0)
  assert.equal(result.projectBytes, readdirSync(project).reduce((n, f) => n + statSync(join(project, f)).size, 0))
  assert.equal(result.pilots, 6)
  assert.equal(result.labs, 1)
  assert.ok(!JSON.stringify(result).includes(root))
  cpSync(project, join(copy, 'project-PJ4'), { recursive: true })
  const audit = auditProjectStore(copy, 'PJ4')
  assert.equal(audit.status, 'DETACHED')
  assert.equal(audit.missing, 6)
  assert.deepEqual(projectReports(copy, 'PJ4', 3, 4), projectReports(root, 'PJ4', 3, 4))
  const different = get(join(demo, 'E1-v1.json'))
  different.tables.inspections[0].state = 'withdrawn'
  appendRevision(copy, different, null)
  assert.throws(() => auditProjectStore(copy, 'PJ4'), /不一致/)
  writeFileSync(join(root, 'dossier-E1', '00000001.json'), '{}')
  assert.throws(() => auditProjectStore(root, 'PJ4'))
  assert.throws(() => auditProjectStore(root, 'PJ1'))
})

test('restoring a missing schedule touches all newly assigned steps even without asset changes', t => {
  const root = temp(t)
  const id = exercise(root, true)
  assert.deepEqual(comparePilotReviews(root, id, 4, 5).directSteps, ['T2'])
  const diff = comparePilotReviews(root, id, 5, 6)
  assert.ok(diff.checks.some(c => c.id === 'schedule.tasks' && c.gap === 'resolved'))
  assert.deepEqual(diff.directSteps, ['T1', 'T2', 'T3'])
  assert.deepEqual(diff.downstreamSteps, [])
})
