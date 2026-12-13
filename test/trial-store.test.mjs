// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { issue, scriptKey } from '../src/core/trial-design.mjs'
import { openTrial, submitTrial, trialReport } from '../src/core/trial-store.mjs'
import { fingerprint } from '../src/core/transfer.mjs'

const read = file => readFileSync(file, 'utf8')
const write = (file, value) => writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
function sandbox(t) {
  const parent = mkdtempSync(join(tmpdir(), 'tsi-trial-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  return parent
}
function pilot(parent, folder = 'fresh') {
  const root = join(parent, folder)
  const receipt = openTrial(root, { pilot: true })
  const key = join(root, 'private.json')
  const plan = JSON.parse(read(key))
  const slots = issue(plan)
  return { root, key, receipt, plan, slots, returns: join(root, 'returns'), file: join(parent, 'answer.json') }
}

// Exercise collection only. These deliberately uniform synthetic answers
// are not expert judgments and are confined to this temporary directory.
function answer({ reviewer, packet }) {
  return { code: packet.code, reviewer, status: 'REVIEWABLE', refs: [packet.facts[0].ref],
    blocks: [], unresolved: [], elapsedMs: 7350, confidence: 3 }
}

test('field pilot issues 24 unique forms and withholds comparisons until the last paired answer', t => {
  const { root, key, receipt, plan, slots, returns, file } = pilot(sandbox(t))
  assert.deepEqual(receipt, { binding: plan.binding, reviewers: 4, cases: 6, forms: 24, assistance: 'local' })
  assert.equal(plan.mode, 'field')
  assert.equal(new Set(slots.map(s => s.packet.code)).size, 24)
  assert.equal(readdirSync(join(root, 'forms')).length, 4)
  for (const slot of slots) {
    const dir = join(root, 'forms', slot.reviewer)
    assert.equal(readdirSync(dir).length, 6)
    const page = read(join(dir, String(slot.index).padStart(2, '0') + '.html'))
    assert.ok(page.includes(slot.packet.code))
    assert.equal(page.includes('id="trial-brief"'), slot.arm === 'assisted')
    for (const hidden of [plan.secret, plan.binding, slot.id, slot.reviewer]) assert.ok(!page.includes(hidden))
  }
  if (process.platform !== 'win32') {
    for (const path of [root, key, returns]) assert.equal(statSync(path).mode & 0o077, 0)
  }
  function partial(count, complete) {
    const report = trialReport(root)
    assert.equal(report.returned.count, count)
    assert.equal(report.paired.count, complete)
    assert.equal(report.groups, null)
    assert.equal(report.outcome, null)
  }
  partial(0, 0)
  const ordered = slots.toSorted((a, b) => a.id.localeCompare(b.id))
  for (const [index, slot] of ordered.entries()) {
    write(file, answer(slot))
    assert.deepEqual(submitTrial(root, file), { binding: receipt.binding, accepted: 1 })
    if (index === 0) partial(1, 0)
    if (index === 3) partial(4, 1)
    if (index === 22) partial(23, 5)
  }
  const { digest, ...report } = trialReport(root)
  assert.equal(digest, fingerprint(report))
  assert.equal(report.authorized, false)
  assert.equal(report.mode, 'field')
  assert.equal(report.binding, receipt.binding)
  assert.deepEqual(report.returned, { count: 24, total: 24, rate: 1 })
  assert.deepEqual(report.paired, { count: 6, total: 6, rate: 1 })
  assert.ok(report.groups.route && report.groups.plant && report.groups.system)
  for (const side of ['manual', 'assisted']) {
    assert.equal(report.outcome[side].votes, 12)
    assert.equal(report.outcome[side].medianMs, 7350)
  }
  assert.equal(report.outcome.delta.medianPairedMs, 0)
  assert.equal(trialReport(root).digest, digest)
  assert.equal(readdirSync(returns).length, 24)
  assert.ok(!JSON.stringify(report).includes(plan.secret))
  assert.ok(!JSON.stringify(report).includes(slots[0].packet.code))
})

test('field-only store rejects foreign, repeated, malformed, overposted and non-regular inputs without residue', t => {
  const parent = sandbox(t)
  const reserved = join(parent, 'reserved')
  for (const options of [{ mode: 'proxy' }, { mode: 'scripted', secret: scriptKey }]) {
    assert.throws(() => openTrial(reserved, { ...options, pilot: true }))
    assert.ok(!existsSync(reserved))
  }
  const { root, key, slots, returns, file } = pilot(parent)
  const foreign = pilot(parent, 'foreign')
  assert.notEqual(foreign.receipt.binding, JSON.parse(read(key)).binding)
  const original = read(key)
  assert.throws(() => openTrial(root, { pilot: true }))
  assert.equal(read(key), original)
  const vote = answer(slots[0])
  const duplicate = JSON.stringify(vote).replace('{', '{"co\\u0064e":"foreign",')
  for (const invalid of [
    answer(foreign.slots[0]), { ...vote, reviewer: 'V999' }, { ...vote, label: 'extra' },
    { ...vote, refs: ['X9999'] }, { ...vote, confidence: 0 }, { ...vote, elapsedMs: 0 },
    { ...vote, blocks: [slots[0].packet.checks[0].id] }, duplicate, '{broken', 'null', '[]'
  ]) {
    write(file, invalid)
    assert.throws(() => submitTrial(root, file))
  }
  assert.throws(() => submitTrial(root, returns))
  assert.deepEqual(readdirSync(returns), [])
  write(file, vote)
  submitTrial(root, file)
  const path = join(returns, vote.code + '.json')
  const raw = read(path)
  write(file, { ...vote, confidence: 5 })
  assert.throws(() => submitTrial(root, file))
  assert.equal(read(path), raw)
  assert.deepEqual(readdirSync(root).sort(), ['forms', 'private.json', 'returns'])
  assert.equal(trialReport(root).returned.count, 1)
})

test('report verifies frozen materials, filename binding, regular files and stored answer structure on every read', t => {
  const { root, key, slots, plan, returns, file } = pilot(sandbox(t))
  const vote = answer(slots[0])
  write(file, vote)
  submitTrial(root, file)
  const first = trialReport(root)
  const path = join(returns, vote.code + '.json')
  const raw = read(path)
  for (const bad of [answer(slots[1]), { ...vote, confidence: 6 }, { ...JSON.parse(raw), confidence: 5 },
    raw.replace('{', '{"status":"CONFLICT",')]) {
    write(path, bad)
    assert.throws(() => trialReport(root))
  }
  unlinkSync(path)
  mkdirSync(path)
  assert.throws(() => trialReport(root))
  rmSync(path, { recursive: true })
  write(path, raw)
  const extra = join(returns, 'extra.txt')
  write(extra, 'unexpected')
  assert.throws(() => trialReport(root))
  unlinkSync(extra)
  const privateData = read(key)
  const changed = structuredClone(plan)
  changed.briefs[0].summary += 'altered'
  for (const bad of [changed, { ...plan, mode: 'proxy' }, { ...plan, binding: '0'.repeat(64) }]) {
    write(key, bad)
    assert.throws(() => trialReport(root))
    write(file, answer(slots[1]))
    assert.throws(() => submitTrial(root, file))
  }
  write(key, privateData)
  assert.equal(trialReport(root).digest, first.digest)
})
