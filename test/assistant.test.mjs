// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { caseReview, challengeIds } from '../src/batch.mjs'
import { assistChange, runHostedAssist, runLiveAssist } from '../src/core/assistant.mjs'
import { fingerprint } from '../src/core/transfer.mjs'

const cli = fileURLToPath(new URL('../src/assist-cli.mjs', import.meta.url))
const ids = challengeIds()
const exactKeys = (obj, names) => assert.deepEqual(Object.keys(obj).sort(), names.split(' ').sort())
const reply = plan => ({ role: 'assistant', content: JSON.stringify(plan) })
const forbidden = /private-data|reviewer|opinion|vote|storage|binding|file:|credential|approval|team|tables|split|expected|noteRef/i

// A synthetic adapter deliberately picks the last admissible evidence instead
// of the local first choice. It never receives a dossier or a reference label.
function choose(packet) {
  const citation = id => ({ id, ref: packet.checks.find(c => c.id === id).refs.at(-1) })
  return { caseId: packet.caseId, authorized: false, gaps: packet.gaps.map(citation),
    actions: packet.roles.map(r => ({ role: r.role, ...citation(r.choices.at(-1)) })) }
}

function verify(result, exercise) {
  const { digest, ...report } = result
  assert.equal(digest, fingerprint(report))
  assert.equal(report.contract, 'tsi.assist/1')
  assert.equal(report.authorized, false)
  assert.equal(report.synthetic, true)
  assert.equal(report.caseId, exercise.id)
  assert.equal(report.status, exercise.after.status)
  assert.equal(report.stage, exercise.change.stage)
  assert.equal(report.retained, exercise.change.retained)
  assert.equal(report.recheck, exercise.change.recheck)
  assert.deepEqual(report.gaps.map(g => g.id).sort(), [...exercise.change.unresolved].sort())
  assert.deepEqual(report.actions.map(a => a.role).sort(), [...exercise.change.pendingRoles].sort())
  for (const gap of report.gaps) {
    const f = exercise.after.findings.find(f => f.id === gap.id)
    assert.equal(gap.reason, f.reason)
    assert.equal(gap.status, f.status)
    assert.deepEqual([...gap.refs].sort(), [...f.refs].sort())
    assert.ok(gap.explanation.includes(gap.refs[0]))
  }
  for (const action of report.actions) {
    const tasks = exercise.change.tasks.filter(t => t.role === action.role && !t.opinion)
    assert.deepEqual(action.tasks, tasks.map(t => t.id))
    assert.ok(action.checks.every(id => tasks.some(t => t.checks.includes(id))))
    assert.ok(action.refs.every(ref => tasks.some(t => t.refs.includes(ref))))
    assert.ok(exercise.after.findings.find(f => f.id === action.checks[0]).refs.includes(action.refs[0]))
    assert.ok(action.action.includes(action.refs[0]))
  }
  assert.doesNotMatch(JSON.stringify(result), /undefined|private-data|credential|noteRef|reviewer|opinion/)
}

test('local output covers all pending roles and every unresolved check without calling a model', t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network') })
  assert.equal(ids.length, 72)
  const bases = new Set()
  for (const caseId of ids) {
    const result = assistChange(caseId)
    verify(result, caseReview(caseId))
    assert.equal(result.mode, 'local')
    assert.equal(result.source, 'local')
    assert.equal(result.failure, '')
    assert.deepEqual(assistChange(caseId), result)
    bases.add(result.basisDigest)
  }
  assert.equal(bases.size, ids.length)
  assert.equal(globalThis.fetch.mock.callCount(), 0)
})

test('host adapters only receive whitelisted projections and can prioritize supported alternatives', async () => {
  let changed = 0
  for (const caseId of ids) {
    let calls = 0
    const result = await runHostedAssist(caseId, async messages => {
      calls++
      assert.deepEqual(messages.map(m => m.role), ['system', 'user'])
      const body = messages[1].content
      assert.doesNotMatch(body, forbidden)
      const packet = JSON.parse(body)
      exactKeys(packet, 'caseId synthetic authorized directSteps downstreamSteps globalChanged changed gaps roles checks')
      assert.equal(packet.caseId, caseId)
      for (const f of packet.checks) exactKeys(f, 'id status reason refs')
      for (const row of packet.changed) exactKeys(row, 'table ref kind fields')
      for (const role of packet.roles) exactKeys(role, 'role choices')
      return reply(choose(packet))
    })
    assert.equal(calls, 1)
    assert.equal(result.mode, 'hosted')
    assert.equal(result.source, 'model', caseId + ' ' + result.failure)
    verify(result, caseReview(caseId))
    const local = assistChange(caseId)
    assert.equal(result.basisDigest, local.basisDigest)
    if (JSON.stringify(local.actions) !== JSON.stringify(result.actions)) changed++
  }
  assert.ok(changed > 0)
})

test('invented citations, omitted conflicts, role substitution and authorization trigger a full local fallback', async () => {
  const id = 'K055'
  const local = assistChange(id)
  assert.equal(local.gaps[0].status, 'BLOCK')
  const errors = [
    [p => { p.authorized = true }, 'invalid_scope'],
    [p => { p.close = true }, 'invalid_scope'],
    [p => { p.caseId = 'K001' }, 'invalid_scope'],
    [p => { p.gaps.shift() }, 'gap_coverage'],
    [p => { p.gaps[0] = p.gaps[1] }, 'gap_coverage'],
    [p => p.gaps.reverse(), 'priority'],
    [p => { p.gaps[0].ref = 'private-data' }, 'uncited'],
    [p => { p.actions.pop() }, 'role_coverage'],
    [p => { p.actions[0].id = 'private-data' }, 'wrong_task'],
    [p => { p.actions[0].ref = 'private-data' }, 'uncited'],
    [p => { p.actions[0].note = 'private-data' }, 'invalid_shape'],
  ]
  for (const [mutate, failure] of errors) {
    const result = await runHostedAssist(id, messages => {
      const plan = choose(JSON.parse(messages[1].content))
      mutate(plan)
      return reply(plan)
    })
    assert.equal(result.source, 'fallback')
    assert.equal(result.failure, failure)
    assert.deepEqual(result.actions, local.actions)
    assert.deepEqual(result.gaps, local.gaps)
    assert.equal(result.authorized, false)
    assert.doesNotMatch(JSON.stringify(result), /private-data/)
  }
})

test('unusable responses and transport errors never leak text or retry', async () => {
  for (const mock of [
    () => { throw Error('private-data') },
    () => ({ role: 'assistant', content: 'private-data' }),
    () => ({ role: 'assistant', content: ' '.repeat(16385) }),
    p => ({ ...reply(p), tool_calls: [{ id: 'write' }] }),
    p => ({ ...reply(p), function_call: { name: 'approve' } }),
    p => ({ role: 'assistant', content: '{"authorized":true,' + JSON.stringify(p).slice(1) }),
  ]) {
    let calls = 0
    const result = await runHostedAssist('K002', messages => {
      calls++
      return mock(choose(JSON.parse(messages[1].content)))
    })
    assert.equal(calls, 1)
    assert.equal(result.source, 'fallback')
    assert.ok(result.failure)
    assert.doesNotMatch(JSON.stringify(result), /private-data/)
  }
})

test('only public IDs can initiate a single bounded request with a fixed destination', async t => {
  const environment = process.env
  t.after(() => { process.env = environment })
  process.env = {}
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body)
    sent.push({ url, redirect: options.redirect, body })
    const message = reply(choose(JSON.parse(body.messages[1].content)))
    return Response.json({ choices: [{ finish_reason: 'stop', message }] })
  })
  assert.equal((await runLiveAssist('K002')).failure, 'no_api_key')
  process.env.DEEPSEEK_API_KEY = 'test-credential'
  for (const bad of [null, [], 'K000', 'K073', 'k002', 'K001 ', '../private-data', { caseId: 'K001' }]) {
    assert.throws(() => assistChange(bad), RangeError)
    await assert.rejects(runLiveAssist(bad), RangeError)
    await assert.rejects(runHostedAssist(bad, () => assert.fail()), RangeError)
  }
  assert.equal(sent.length, 0)
  const result = await runLiveAssist('K002')
  assert.equal(result.source, 'model')
  assert.equal(result.mode, 'live')
  assert.equal(sent.length, 1)
  const [{ url, redirect, body }] = sent
  assert.equal(url, 'https://api.deepseek.com/chat/completions')
  assert.equal(redirect, 'error')
  assert.equal(body.model, 'deepseek-flash')
  assert.equal(body.max_tokens, 2048)
  assert.deepEqual(body.response_format, { type: 'json_object' })
  assert.doesNotMatch(JSON.stringify(sent), forbidden)
})

test('CLI accepts only a catalogue id and the optional live flag', () => {
  const run = args => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8',
    env: { DEEPSEEK_API_KEY: '' } })
  const result = run(['K019'])
  assert.equal(result.status, 0)
  assert.deepEqual(JSON.parse(result.stdout), assistChange('K019'))
  const fallback = run(['K019', '--live'])
  assert.equal(fallback.status, 1)
  assert.equal(JSON.parse(fallback.stdout).failure, 'no_api_key')
  for (const args of [[], ['K019', '--live', 'private-data'], ['K002', '--url'], ['K999'], ['../private-data']]) {
    const invalid = run(args)
    assert.equal(invalid.status, 2)
    assert.equal(invalid.stdout, '')
    assert.doesNotMatch(invalid.stderr, /private-data/)
  }
})
