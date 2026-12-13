// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { demoInput } from '../src/dossier.mjs'
import { demoTeam as team } from '../src/change.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { appendRevision } from '../src/core/revisions.mjs'
import { changePacket, readChange, submitChange } from '../src/core/change-store.mjs'

const bogus = '0'.repeat(64)
const journal = root => join(root, 'changes-E1')
const lock = root => join(root, '.write-E1')
const snapshot = root => fs.readdirSync(root, { recursive: true }).sort().map(name => {
  const path = join(root, name)
  return [name, fs.statSync(path).isDirectory() ? null : fingerprint(fs.readFileSync(path, 'utf8'))]
})
function fixture(t, open = true) {
  const root = fs.mkdtempSync(join(tmpdir(), 'tsi-moc-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const from = appendRevision(root, demoInput('R1'), null).revision.hash
  const to = appendRevision(root, demoInput('R2'), from).revision.hash
  const command = { type: 'open', id: 'M1', requestRef: 'REQ1', reason: 'SUPPLIER', from, to, team }
  const submit = (head, action) => submitChange(root, 'E1', head, action)
  const packet = role => changePacket(root, 'E1', role)
  const vote = seat => ({ type: 'vote', answer: { reviewer: team[seat], code: packet(seat).code,
    status: 'NEEDS_REVIEW', refs: ['Z2', 'X2'] } })
  return { root, command, submit, packet, vote, read: () => readChange(root, 'E1'),
    initial: open ? submit(null, command) : null }
}

test('change opening requires real revision hashes, an explicit head and distinct independent identities', t => {
  const { root, submit, packet, command, read } = fixture(t, false)
  const original = snapshot(root)
  assert.throws(read)
  assert.throws(() => packet('A'))
  assert.throws(() => submit(undefined, command))
  assert.throws(() => submit(bogus, command))
  assert.throws(() => submitChange(root, '../E1', null, command))
  assert.throws(() => submitChange(root, 'E2', null, command))
  const accessor = Object.defineProperty({ ...command }, 'team', { get() { assert.fail('must not call getters') } })
  for (const invalid of [
    { ...command, from: command.to }, { ...command, from: command.to, to: command.from },
    { ...command, to: bogus }, { ...command, secret: bogus }, { ...command, authorized: 'true' },
    ...[team.B, team.quality, team.owner, 'U1'].map(A => ({ ...command, team: { ...team, A } })),
    accessor, new Proxy(command, {}), { ...command, [Symbol()]: 'unexpected' }
  ]) assert.throws(() => submit(null, invalid), validationError)
  appendRevision(root, demoInput('R3'), command.to)
  assert.throws(() => submit(null, command), /换版/)
  assert.deepEqual(snapshot(root).filter(([name]) => !name.endsWith('00000003.json')), original)
})

function validationError(err) {
  return err instanceof Error && !(err instanceof assert.AssertionError)
}

test('preview is side-effect free, filters task records and keeps coordinator secrets and first answers private', t => {
  const { root, submit, packet, read, vote, initial } = fixture(t)
  const original = snapshot(root)
  const file = join(journal(root), '00000001.json')
  const { secret } = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.match(secret, /^[a-f0-9]{64}$/)
  if (process.platform !== 'win32') {
    for (const path of [file, journal(root)]) assert.equal(fs.statSync(path).mode & 0o077, 0)
  }
  const blind = packet('B')
  assert.deepEqual(Object.keys(blind), ['code', 'facts'])
  assert.deepEqual(packet('A').facts, blind.facts)
  for (const role of ['C', 'owner', 'unknown']) assert.throws(() => packet(role))
  const professional = packet('equipment')
  assert.ok(professional.tasks.every(task => task.role === 'equipment'))
  const refs = new Set(professional.tasks.flatMap(task => task.refs))
  assert.ok(professional.records.every(r => refs.has(r.ref) && !('authorizationRef' in r) && !('reviewer' in r)))
  professional.tasks[0].refs.push('EXTRA1')
  assert.notDeepEqual(packet('equipment'), professional)
  assert.deepEqual(read(), initial)
  assert.deepEqual(snapshot(root), original)
  const a = vote('A')
  const pending = submit(initial.head, a)
  assert.deepEqual(pending.submitted, ['A'])
  assert.equal(pending.verdict, null)
  assert.equal(pending.independent, 'PENDING')
  assert.ok(!('decisions' in pending.audit.at(-1)))
  assert.deepEqual(packet('B'), blind)
  assert.throws(() => packet('A'))
  const visible = JSON.stringify([pending, read(), packet('B'), packet('equipment')])
  for (const hidden of [secret, a.answer.code, team.A]) assert.ok(!visible.includes(hidden))
})

test('changed seats, duplicate submissions, invalid references and foreign ballots do not enter the journal', t => {
  const { root, initial, submit, vote, read } = fixture(t)
  const a = vote('A')
  const b = vote('B')
  const foreign = fixture(t).vote('A')
  const original = snapshot(root)
  const wrong = [
    { reviewer: team.B }, { reviewer: team.owner }, { reviewer: team.C }, { reviewer: 'UN1' },
    { seat: 'A' }, { status: 'PASS' }, { refs: [] }, { refs: ['Z2', 'Z2'] }, { refs: ['Z4'] },
    { code: foreign.answer.code }
  ]
  for (const edit of wrong) {
    assert.throws(() => submit(initial.head, { ...a, answer: { ...a.answer, ...edit } }))
  }
  assert.deepEqual(snapshot(root), original)
  const first = submit(initial.head, a)
  assert.throws(() => submit(initial.head, b), /基线/)
  assert.throws(() => submit(first.head, a))
  assert.throws(() => submit(first.head, { ...a, answer: { ...a.answer, reviewer: team.B } }))
  assert.deepEqual(read(), first)
  const done = submit(first.head, b)
  assert.equal(done.independent, 'ALIGNED')
  assert.throws(() => vote('C'))
  assert.equal(done.canClose, false)
})

test('opinions are atomic and scoped by role, reviewer, round, task digest, unresolved checks and evidence', t => {
  const { root, initial, submit, packet, read } = fixture(t)
  const tasks = packet('equipment').tasks
  const task = tasks.find(t => t.step === 'T2')
  const sibling = tasks.find(t => t.step === 'T1')
  const item = { task: task.id, digest: task.digest, verdict: 'REWORK', reason: 'SCOPE',
    refs: [task.refs[0]], noteRef: 'OP1' }
  const action = { type: 'opinion', binding: initial.binding, role: 'equipment',
    reviewer: team.equipment, items: [item] }
  const outside = sibling.refs.find(r => !task.refs.includes(r))
  assert.ok(outside && task.unresolved.length)
  const original = snapshot(root)
  const edits = [
    { reviewer: team.quality }, { role: 'quality', reviewer: team.quality }, { binding: bogus },
    { items: [item, item] }, { items: [item, { ...item, task: sibling.id, digest: bogus }] },
    ...[{ digest: sibling.digest }, { refs: [outside] }, { refs: [] }, { refs: [...item.refs, ...item.refs] },
      { verdict: 'ACCEPT', reason: 'SUPPORTED' }, { verdict: ['ACCEPT'], reason: 'SUPPORTED' },
      { reason: 'SUPPORTED' }, { noteRef: 'invalid' }, { extra: 'YES' }].map(change => ({ items: [{ ...item, ...change }] }))
  ]
  for (const edit of edits) assert.throws(() => submit(initial.head, { ...action, ...edit }))
  assert.deepEqual(snapshot(root), original)
  const valid = submit(initial.head, action)
  assert.throws(() => submit(valid.head, action))
  assert.throws(() => submit(valid.head, { type: 'close', binding: valid.binding, owner: team.owner, recordRef: 'END1' }))
  assert.deepEqual(read(), valid)
  assert.ok(packet('equipment').tasks.every(t => t.id !== task.id))
})

test('a newer archive blocks old packets and commands, even when a later revision restores identical tables', t => {
  const { root, submit, packet, initial, read, vote, command } = fixture(t)
  const first = vote('A')
  const old = vote('B')
  const pending = submit(initial.head, first)
  const next = appendRevision(root, demoInput('R3'), command.to).revision
  const restored = appendRevision(root, demoInput('R2'), next.hash).revision
  assert.equal(restored.digest, initial.after.digest)
  assert.notEqual(restored.hash, command.to)
  assert.equal(read().stale, true)
  assert.equal(read().canClose, false)
  assert.throws(() => packet('B'))
  assert.throws(() => packet('quality'))
  assert.throws(() => submit(pending.head, old), /换版/)
  const advance = { type: 'advance', binding: initial.binding, owner: team.owner, to: next.hash, responseRef: 'FIX1' }
  assert.throws(() => submit(pending.head, { ...advance, owner: team.A }))
  assert.throws(() => submit(pending.head, { ...advance, to: restored.hash }), /逐版/)
  const midpoint = submit(pending.head, advance)
  assert.equal(midpoint.stale, true)
  assert.deepEqual(midpoint.submitted, [])
  assert.throws(() => submit(midpoint.head, { ...advance, to: restored.hash }))
  const current = submit(midpoint.head, { ...advance, binding: midpoint.binding, to: restored.hash, responseRef: 'FIX2' })
  assert.equal(current.stale, false)
  assert.equal(current.round, 3)
  assert.notEqual(current.binding, initial.binding)
  assert.notEqual(packet('B').code, old.answer.code)
  for (const expired of [first, old]) assert.throws(() => submit(current.head, expired))
  assert.deepEqual(read(), current)
})

test('reads, packets and new submissions fail on a broken journal, forged vote or altered dossier', t => {
  const { root, read, packet, submit, initial, vote } = fixture(t)
  const second = vote('B')
  const pending = submit(initial.head, vote('A'))
  const first = join(journal(root), '00000001.json')
  const last = join(journal(root), '00000002.json')
  const revision = join(root, 'dossier-E1', '00000001.json')
  function refuse() {
    assert.throws(read)
    assert.throws(() => packet('B'))
    assert.throws(() => submit(pending.head, second))
    assert.ok(!fs.existsSync(lock(root)))
  }
  for (const file of [first, last, revision]) {
    const raw = fs.readFileSync(file)
    fs.writeFileSync(file, Buffer.concat([raw, Buffer.from(' ')]))
    refuse()
    fs.writeFileSync(file, raw)
  }
  const raw = fs.readFileSync(last)
  const { hash, ...body } = JSON.parse(raw)
  assert.equal(hash, pending.head)
  const forged = { ...body.command, answer: { ...body.command.answer, reviewer: team.B } }
  for (const edit of [{ parent: bogus }, { authorized: true }, { binding: bogus }, { command: forged }]) {
    const altered = { ...body, ...edit }
    fs.writeFileSync(last, JSON.stringify({ ...altered, hash: fingerprint(altered) }) + '\n')
    refuse()
  }
  fs.writeFileSync(last, raw)
  const start = fs.readFileSync(first)
  fs.unlinkSync(first)
  refuse()
  fs.writeFileSync(first, start)
  assert.deepEqual(read(), pending)
})

test('the shared writer lock and failed link publication leave the old head and no partial change', t => {
  const { root, initial, submit, read, vote, command } = fixture(t)
  const a = vote('A')
  const original = snapshot(root)
  fs.writeFileSync(lock(root), 'occupied', { flag: 'wx' })
  assert.throws(() => submit(initial.head, a), /busy/)
  assert.throws(() => appendRevision(root, demoInput('R3'), command.to), /busy/)
  assert.equal(fs.readFileSync(lock(root), 'utf8'), 'occupied')
  fs.unlinkSync(lock(root))
  const hook = t.mock.method(fs, 'linkSync', () => { throw new Error('publication failure') })
  syncBuiltinESMExports()
  try {
    assert.throws(() => submit(initial.head, a), /publish/)
  } finally {
    hook.mock.restore()
    syncBuiltinESMExports()
  }
  assert.deepEqual(snapshot(root), original)
  assert.deepEqual(read(), initial)
  assert.deepEqual(submit(initial.head, a).submitted, ['A'])
})

test('concurrent valid submissions from one change head publish once and the loser can rebase', async t => {
  const { root, initial, read, submit, vote } = fixture(t)
  const run = promisify(execFile)
  const script = [
    'import {submitChange} from ' + JSON.stringify(new URL('../src/core/change-store.mjs', import.meta.url).href),
    "try { submitChange(process.argv[1], 'E1', process.argv[2], JSON.parse(process.argv[3])); console.log('saved') }",
    "catch (error) { if (!/busy|基线过期/.test(error.message)) throw error; console.log('stale') }"
  ].join('\n')
  const answers = [vote('A'), vote('B')]
  const results = await Promise.all(answers.map(action =>
    run(process.execPath, ['--input-type=module', '-e', script, root, initial.head, JSON.stringify(action)])))
  const outcomes = results.map(r => r.stdout.trim())
  assert.deepEqual(outcomes.toSorted(), ['saved', 'stale'])
  const current = read()
  assert.equal(current.submitted.length, 1)
  assert.equal(current.audit.at(-1).version, 2)
  assert.deepEqual(fs.readdirSync(journal(root)).sort(), ['00000001.json', '00000002.json'])
  assert.deepEqual(fs.readdirSync(root).sort(), ['changes-E1', 'dossier-E1'])
  assert.equal(submit(current.head, answers[outcomes.indexOf('stale')]).independent, 'ALIGNED')
})
