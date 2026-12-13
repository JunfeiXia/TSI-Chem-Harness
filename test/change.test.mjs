// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { demoInput } from '../src/dossier.mjs'
import { demoTeam } from '../src/change.mjs'
import { appendRevision, changeDemo, changePacket, changeScenarios, changeSummary, readChange,
  reviewRoles, submitChange } from '../src/index.mjs'

const workspace = t => {
  const root = mkdtempSync(join(tmpdir(), 'tsi-moc-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function round(t) {
  const root = workspace(t)
  const save = (key, parent) => appendRevision(root, demoInput(key), parent).revision.hash
  const first = save('R1', null)
  const second = save('R2', first)
  const third = save('R3', second)
  const request = { type: 'open', id: 'M1', team: demoTeam, reason: 'SUPPLIER',
    requestRef: 'REQ1', from: first, to: third }
  let status = submitChange(root, 'E1', null, request)
  function send(command) {
    status = submitChange(root, 'E1', status.head, command)
    return status
  }
  const packet = key => changePacket(root, 'E1', key)
  const close = () => send({ type: 'close', owner: demoTeam.owner, binding: status.binding, recordRef: 'END1' })
  const vote = (seat, refs, verdict = 'REVIEWABLE') => send({ type: 'vote',
    answer: { reviewer: demoTeam[seat], code: packet(seat).code, status: verdict, refs } })
  function collect(reject = false) {
    let index = 0
    for (const role of reviewRoles) {
      const items = packet(role).tasks.map(task => {
        const opposition = reject && role === 'procurement'
        return { task: task.id, digest: task.digest, verdict: opposition ? 'REJECT' : 'ACCEPT',
          reason: opposition ? 'OBJECTION' : 'SUPPORTED', refs: [task.refs.at(-1)], noteRef: 'NO' + ++index }
      })
      send({ type: 'opinion', binding: status.binding, reviewer: demoTeam[role], role, items })
    }
    return status
  }
  return { root, send, close, collect, vote, request, save, packet }
}

test('matching assessments need all six professional reviews and an explicit owner close', t => {
  const { root, send, close, collect, vote, request, save, packet } = round(t)
  assert.equal(vote('B', ['J2', 'W2']).independent, 'PENDING')
  assert.equal(vote('A', ['W2', 'J2']).independent, 'ALIGNED')
  assert.throws(() => packet('C'))
  assert.throws(close)
  const ready = collect()
  assert.equal(ready.canClose, true)
  assert.equal(ready.stage, 'READY')
  assert.throws(() => send({ type: 'close', owner: demoTeam.ehs, binding: ready.binding, recordRef: 'END1' }))
  const closed = close()
  assert.equal(closed.stage, 'CLOSED')
  assert.equal(closed.authorized, false)
  assert.equal(closed.canClose, false)
  assert.deepEqual(readChange(root, 'E1'), closed)
  assert.throws(close)
  assert.throws(() => packet('A'))
  const fourth = save('R4', request.to)
  assert.equal(readChange(root, 'E1').stale, true)
  assert.throws(() => send({ ...request, id: 'M2', to: fourth }))
  assert.throws(() => send({ ...request, from: request.to, to: fourth }))
  const next = send({ ...request, id: 'M2', from: request.to, to: fourth })
  assert.equal(next.retained, 0)
  assert.ok(next.tasks.every(t => !t.opinion))
  assert.equal(next.stage, 'REWORK')
  assert.ok(next.audit.some(e => e.id === 'M1' && e.type === 'close'))
  assert.throws(close)
})

test('reference-only disagreements require a third voter, who can return the case for rework', t => {
  const { close, collect, vote, packet } = round(t)
  collect()
  vote('A', ['W3'])
  assert.throws(() => packet('C'))
  assert.equal(vote('B', ['W2']).stage, 'DISPUTE')
  assert.throws(close)
  const result = vote('C', ['J2'], 'NEEDS_REVIEW')
  assert.equal(result.independent, 'ADJUDICATED')
  assert.equal(result.stage, 'REWORK')
  assert.equal(result.verdict, 'NEEDS_REVIEW')
  assert.throws(close)
  assert.throws(() => packet('C'))
})

test('independent agreement cannot bypass professional objections or a moved dossier head', t => {
  const rejected = round(t)
  rejected.collect(true)
  rejected.vote('A', ['W2'])
  const status = rejected.vote('B', ['W2'])
  assert.equal(status.stage, 'REWORK')
  assert.deepEqual(status.pendingRoles, ['procurement'])
  assert.throws(rejected.close)
  const drift = round(t)
  drift.collect()
  drift.vote('A', ['W2'])
  const ready = drift.vote('B', ['W2'])
  assert.ok(ready.canClose)
  drift.save('R4', drift.request.to)
  assert.equal(readChange(drift.root, 'E1').canClose, false)
  assert.throws(drift.close)
  assert.equal(readChange(drift.root, 'E1').head, ready.head)
})

test('scripted and persisted E1 scenarios agree, keeping the clean trial free of scripted conclusions', t => {
  const root = workspace(t)
  const cli = fileURLToPath(new URL('../src/change-cli.mjs', import.meta.url))
  const run = (expected, ...args) => {
    const run = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' })
    assert.equal(run.status, expected, run.stderr)
    if (expected === 0) return JSON.parse(run.stdout)
    assert.equal(run.stdout, '')
    assert.ok(!run.stderr.includes(root))
  }
  const result = run(0, 'demo', 'session')
  run(2, 'demo', 'session')
  const read = file => readFileSync(join(root, 'session', file), 'utf8')
  assert.deepEqual(Object.keys(result.scenarios), changeScenarios)
  const expected = ['REWORK', 'REVIEW', 'DISPUTE', 'CLOSED', 'REWORK', 'REWORK']
  for (const [index, key] of changeScenarios.entries()) {
    const actual = JSON.parse(read('simulation/' + key + '.json'))
    const report = changeDemo(key)
    assert.equal(actual.stage, expected[index])
    assert.equal(changeSummary(key).stage, actual.stage)
    assert.equal(actual.before.digest, report.before.digest)
    assert.equal(actual.after.digest, report.after.digest)
    assert.deepEqual(actual.unresolved, report.unresolved)
    assert.deepEqual(actual.tasks.map(task => [task.id, task.disposition, task.opinion?.verdict]),
      report.tasks.map(task => [task.id, task.disposition, task.opinion?.verdict]))
    assert.ok(!actual.authorized && actual.synthetic)
    assert.doesNotMatch(JSON.stringify(actual), /"secret"|"code":/)
  }
  const renewed = JSON.parse(read('simulation/supplement.json'))
  assert.equal(renewed.retained, 8)
  assert.equal(renewed.recheck, 6)
  assert.equal(renewed.independent, 'PENDING')
  const supplier = JSON.parse(read('simulation/supplier.json'))
  for (const task of renewed.tasks.filter(t => t.opinion)) {
    assert.equal(task.opinion.versionHash, supplier.after.hash)
    assert.equal(task.opinion.binding, supplier.binding)
    assert.notEqual(task.opinion.binding, renewed.binding)
  }
  assert.equal(changeDemo('line').retained, 0)
  const trial = 'session/trial/store'
  const blank = run(0, 'status', trial, 'E1')
  assert.equal(blank.recheck, 14)
  assert.equal(blank.audit.length, 1)
  assert.equal(blank.head, result.trial.head)
  assert.equal(run(0, 'report', trial, 'E1', 'coordinator.html').head, blank.head)
  assert.ok(readFileSync(join(root, 'coordinator.html'), 'utf8').includes(blank.head))
  run(2, 'report', trial, 'E1', 'coordinator.html')
  assert.notEqual(read('trial/A.html'), read('trial/B.html'))
  assert.doesNotMatch(read('trial/A.html'), /"binding"|V11|V12|V13|OP1/)
  for (const role of reviewRoles) assert.match(read('trial/' + role + '.html'), /id="opinion"/)
  run(2, 'form', trial, 'E1', 'C', 'arb.html')
  run(2, 'form', trial, 'E1', 'A', 'session/trial/A.html')
  const { code } = changePacket(join(root, trial), 'E1', 'A')
  const answer = { reviewer: demoTeam.A, code, status: 'REVIEWABLE', refs: ['J2'] }
  writeFileSync(join(root, 'a.json'), JSON.stringify(answer).replace('{','{"reviewer":"V11",'))
  run(2, 'submit', trial, 'E1', blank.head, 'a.json')
  writeFileSync(join(root, 'a.json'), JSON.stringify(answer))
  const receipt = run(0, 'submit', trial, 'E1', blank.head, 'a.json')
  assert.equal(receipt.independent, 'PENDING')
  run(2, 'submit', trial, 'E1', receipt.head, 'a.json')
  assert.equal(run(0, 'status', trial, 'E1').head, receipt.head)
})
