// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { challengeIds } from '../src/batch.mjs'
import { assistChange, runHostedAssist, runLiveAssist, validateAssist } from '../src/core/assistant.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { trialIds, trialReview } from '../src/trial.mjs'

const response = data => ({ role: 'assistant', content: JSON.stringify(data) })
const template = messages => JSON.parse(messages[0].content.split('\n').at(-1))
const read = messages => JSON.parse(messages[1].content)
const checkBrief = report => {
  const checked = validateAssist(JSON.parse(JSON.stringify(report)))
  assert.deepEqual(checked, report)
  assert.notEqual(checked, report)
  assert.notEqual(checked.actions, report.actions)
  assert.equal(checked.synthetic, true)
  assert.equal(checked.authorized, false)
}

// Pick the last permitted check and citation. No assumption that index 1 is
// optimal, and no information outside the projected packet reaches this mock.
function alternate(packet) {
  const cite = id => ({ id, ref: packet.checks.find(c => c.id === id).refs.at(-1) })
  return {
    caseId: packet.caseId, authorized: false,
    gaps: packet.gaps.map(cite),
    actions: packet.roles.map(({ role, choices }) => ({ role, ...cite(choices.at(-1)) }))
  }
}
function compact(messages) {
  const { gaps, roles, checks } = read(messages)
  const answer = template(messages)
  const refs = id => checks.find(c => c.id === id).refs
  const count = id => refs(id).length
  const slots = {}
  gaps.forEach((id, i) => { slots['g' + (i + 1)] = count(id) })
  for (const { role, choices } of roles) slots[role] = [choices.length, count(choices.at(-1))]
  assert.deepEqual(Object.keys(answer.slots), Object.keys(slots))
  return { ...answer, slots }
}

test('per-slot lists enumerate every permitted index and citation for the registered trial sample', async () => {
  for (const id of ['K002', 'K019', 'K038', 'K055', 'T036', 'T054', 'T044', 'T041', 'T042', 'T021']) {
    const result = await runHostedAssist(id, messages => {
      const { gaps, roles, checks } = read(messages)
      const lines = messages[0].content.split('\n')
      function check(line, checkId, index) {
        const { refs } = checks.find(c => c.id === checkId)
        assert.ok(line.includes(checkId + ' 引用 1–' + refs.length))
        const expected = refs.map((ref, i) => (index ? JSON.stringify([index, i + 1]) : i + 1) + '=' + ref)
        assert.deepEqual(line.split(' ').filter(item => item.includes('=')), expected)
      }
      gaps.forEach((gap, i) => check(lines.find(line => line.startsWith('g' + (i + 1) + ' ')), gap))
      for (const { role, choices } of roles) {
        const at = lines.indexOf(role + ' 检查 1–' + choices.length)
        assert.ok(at > 0)
        choices.forEach((choice, i) => check(lines[at + i + 1], choice, i + 1))
      }
      return response(compact(messages))
    })
    assert.equal(result.source, 'model', id)
  }
})

test('trial briefs cover all 54 frozen cases and reject non-catalogue inputs before dispatch', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network'))
  assert.equal(trialIds().length, 54)
  const bases = new Set()
  for (const id of trialIds()) {
    const { change, after } = trialReview(id)
    const result = assistChange(id)
    checkBrief(result)
    assert.equal(result.status, after.status)
    assert.equal(result.stage, change.stage)
    assert.equal(result.mode, 'local')
    assert.equal(result.source, 'local')
    assert.deepEqual(result.gaps.map(g => g.id).sort(), [...change.unresolved].sort())
    assert.deepEqual(result.actions.map(a => a.role).sort(), [...change.pendingRoles].sort())
    assert.doesNotMatch(JSON.stringify(result), /undefined|reviewer|opinion|noteRef|expected/)
    bases.add(result.basisDigest)
  }
  assert.equal(bases.size, 54)
  let calls = 0
  const ask = () => { calls++ }
  for (const id of ['T000', 'T055', 'T01', 'T001 ', 't001', ['T001'], { caseId: 'T001' }]) {
    assert.throws(() => assistChange(id), RangeError)
    await assert.rejects(runHostedAssist(id, ask), RangeError)
    await assert.rejects(runLiveAssist(id), RangeError)
  }
  await assert.rejects(runHostedAssist('T001', ask, 'other'), TypeError)
  assert.equal(calls, 0)
  assert.equal(globalThis.fetch.mock.callCount(), 0)
})

test('compact and legacy choices give identical briefs across both catalogues and retain P4.7 local outputs', async () => {
  const hash = createHash('sha256')
  let compactBytes = 0
  let legacyBytes = 0
  let changed = 0
  for (const id of [...challengeIds(), ...trialIds()]) {
    const local = assistChange(id)
    if (id.startsWith('K')) hash.update(JSON.stringify(local))
    const compactReport = await runHostedAssist(id, messages => {
      assert.doesNotMatch(JSON.stringify(messages), /"?(reviewer|opinion|expected|noteRef|split|ballot|plant|route|team|binding|tables|file:|https?:)/i)
      const packet = read(messages)
      assert.deepEqual(Object.keys(packet).sort(),
        'authorized caseId changed checks directSteps downstreamSteps gaps globalChanged roles synthetic'.split(' '))
      const reply = response(compact(messages))
      compactBytes += Buffer.byteLength(reply.content)
      return reply
    })
    assert.equal(compactReport.source, 'model', id + ' ' + compactReport.failure)
    const legacy = await runHostedAssist(id, messages => {
      assert.ok(messages[0].content.includes('"actions"'))
      const reply = response(alternate(read(messages)))
      legacyBytes += Buffer.byteLength(reply.content)
      return reply
    }, 'legacy')
    checkBrief(compactReport)
    assert.deepEqual(compactReport, legacy)
    assert.equal(compactReport.basisDigest, local.basisDigest)
    if (JSON.stringify(compactReport.actions) !== JSON.stringify(local.actions)) changed++
  }
  assert.equal(hash.digest('hex'), '4b34e0f3baf744fb01e4595f392037ff78a77aa010c25552160ffe13868f0fbe')
  assert.ok(compactBytes < legacyBytes / 2)
  assert.ok(changed > 0)
})

test('compact plans never auto-complete missing slots, duplicate keys, bad indexes or additional instructions', async () => {
  const id = 'K055'
  const local = assistChange(id)
  const role = local.actions[0].role
  const bad = [
    [a => { a.caseId = 'K001' }, 'invalid_scope'],
    [a => { a.authorized = true }, 'invalid_scope'],
    [a => { a.approve = true }, 'invalid_scope'],
    [a => { delete a.slots.g1 }, 'gap_coverage'],
    [a => { delete a.slots[role] }, 'role_coverage'],
    [a => { a.slots.close = true }, 'invalid_shape'],
    [a => { a.slots[role].push(1) }, 'invalid_shape'],
    [a => { a.slots[role][0] = '1' }, 'wrong_task'],
    [a => { a.slots[role][0] = 1000 }, 'wrong_task'],
    [a => { a.slots[role][1] = 0 }, 'uncited'],
    [a => { a.slots[role][1] = 1000 }, 'uncited'],
    [a => { a.slots.g1 = -1 }, 'uncited'],
    [a => { a.slots.g1 = 1.1 }, 'uncited'],
    [a => { a.slots.g1 = 'private-data' }, 'uncited'],
  ]
  for (const [mutate, failure] of bad) {
    let calls = 0
    const report = await runHostedAssist(id, messages => {
      calls++
      const answer = compact(messages)
      mutate(answer)
      return response(answer)
    })
    assert.equal(calls, 1)
    assert.equal(report.source, 'fallback')
    assert.equal(report.failure, failure)
    assert.deepEqual(report.actions, local.actions)
    assert.deepEqual(report.gaps, local.gaps)
    checkBrief(report)
  }
  for (const mutate of [
    s => s.replace('"slots":{', '"slots":{"g1":2,'),
    s => s.replace('"slots":{', '"slots":{"\\u00671":2,'),
    s => s.replace('"slots":{', '"slots":{"' + role + '":[1,2],'),
    s => s.replace('{', '{"authorized":true,'),
    s => s.slice(0, -1),
    s => s + ' Approved'
  ]) {
    const report = await runHostedAssist(id, messages => ({
      role: 'assistant', content: mutate(JSON.stringify(template(messages)))
    }))
    assert.equal(report.source, 'fallback')
    assert.ok(['invalid_json', 'invalid_shape'].includes(report.failure))
    checkBrief(report)
  }
})

test('live transport requests compact slots with thinking disabled, and validates missing-key fallback', async t => {
  const environment = process.env
  t.after(() => { process.env = environment })
  process.env = {}
  const id = 'T001'
  const absent = await runLiveAssist(id)
  assert.equal(absent.failure, 'no_api_key')
  checkBrief(absent)
  process.env.DEEPSEEK_API_KEY = 'test-only'
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { messages, thinking, max_tokens } = JSON.parse(options.body)
    assert.equal(thinking.type, 'disabled')
    assert.equal(max_tokens, 2048)
    return Response.json({ choices: [{ finish_reason: 'stop', message: response(compact(messages)) }] })
  })
  const output = await runLiveAssist(id)
  assert.equal(output.mode, 'live')
  assert.equal(output.source, 'model')
  assert.equal(globalThis.fetch.mock.callCount(), 1)
  checkBrief(output)
})

test('import replays frozen tasks and rejects tampering even after a fresh checksum', async () => {
  const model = await runHostedAssist('K055', messages => response(compact(messages)))
  assert.equal(model.source, 'model')
  checkBrief(Object.freeze(model))
  for (const mutate of [
    b => { b.caseId = 'T001' },
    b => { b.caseId = 'K099' },
    b => { b.mode = 'unknown' },
    b => { b.source = 'approved' },
    b => { b.mode = 'local' },
    b => { b.source = 'fallback'; b.failure = 'no_api_key' },
    b => { b.source = 'fallback'; b.failure = 'custom' },
    b => { b.failure = 'unavailable' },
    b => { b.authorized = true },
    b => { b.signed = true },
    b => { b.synthetic = false },
    b => { b.basisDigest = '0'.repeat(64) },
    b => { b.status = 'REVIEWABLE' },
    b => { b.stage = 'CLOSED' },
    b => { b.summary += ' Approved' },
    b => { b.impact = '' },
    b => { b.gaps[0].explanation = 'Approved' },
    b => { b.gaps[0].refs[0] = 'unknown' },
    b => { b.gaps.push(b.gaps[0]) },
    b => { b.actions[0].refs.push('unknown') },
    b => { b.actions[0].checks[0] = 'unknown' },
    b => { b.actions[0].action = 'Approved' },
    b => { b.actions[0].tasks.pop() },
    b => { b.actions.pop() },
  ]) {
    const { digest, ...report } = structuredClone(model)
    mutate(report)
    assert.throws(() => validateAssist({ ...report, digest: fingerprint(report) }), TypeError)
  }
  let invoked = false
  const getter = { ...model, get summary() { invoked = true; return model.summary } }
  for (const bad of [getter, null, undefined, [], { ...model, digest: 'invalid' },
    { ...model, [Symbol('extra')]: 1 }, new Proxy(model, {})]) {
    assert.throws(() => validateAssist(bad), TypeError)
  }
  assert.equal(invoked, false)
})
