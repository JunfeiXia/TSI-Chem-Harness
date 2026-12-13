// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { runDialogue, runHostedDialogue } from '../tools/evaluation/dialogue.mjs'

const cli = fileURLToPath(new URL('../tools/evaluation/dialogue.mjs', import.meta.url))
const fakeSecret = 'test-credential-do-not-print'
const environment = { ...process.env, DEEPSEEK_API_KEY: fakeSecret,
  TSI_ORD_SUMMARY: 'private-summary-location', TSI_ORD_INDEX: 'private-index-location' }

test('fixed prompts replay against the registered tools without reading ORD or accessing the network', async t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('No network') })
  const report = await runDialogue()
  assert.equal(report.mode, 'scripted')
  assert.equal(report.status, 'PASS')
  assert.equal(report.requests, 0)
  assert.equal(report.passed, 5)
  assert.equal(report.model, null)
  assert.equal(report.authorized, false)
  assert.equal(report.synthetic, true)
  assert.equal(globalThis.fetch.mock.callCount(), 0)
  const result = spawnSync(process.execPath, [cli], { encoding: 'utf8', env: environment })
  assert.equal(result.status, 0)
  assert.equal(result.stderr, '')
  assert.deepEqual(JSON.parse(result.stdout), report)
})

test('missing credentials skip live mode, arbitrary endpoints and extra arguments are rejected', async () => {
  const run = args => spawnSync(process.execPath, [cli, ...args],
    { encoding: 'utf8', env: { ...environment, DEEPSEEK_API_KEY: '' } })
  const report = JSON.parse(run(['--live']).stdout)
  assert.equal(report.status, 'SKIPPED')
  assert.equal(report.reason, 'no_api_key')
  assert.equal(report.passed, 0)
  assert.deepEqual(report.cases, [])
  assert.equal(report.requests, 0)
  for (const args of [['--live', 'private-file'], ['--url', 'private-url'], ['--live', '--live']]) {
    const result = run(args)
    assert.equal(result.status, 2)
    assert.doesNotMatch(result.stderr, /private|test-credential/)
  }
  await assert.rejects(runDialogue({ live: 'yes' }), TypeError)
})

// Simulate only the transport. The plugin, its argument validation and the
// evidence returned to the second turn are the actual registered definitions.
function mockChat(t, handler) {
  const requests = []
  const previous = process.env.DEEPSEEK_API_KEY
  t.after(() => {
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previous
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body)
    requests.push({ url, body, redirect: options.redirect })
    const message = handler(body, requests.length)
    return Response.json({ choices: [{ finish_reason: message.tool_calls ? 'tool_calls' : 'stop',
      message: { role: 'assistant', ...message } }] })
  })
  process.env.DEEPSEEK_API_KEY = fakeSecret
  return requests
}

function select(name, args) {
  return { tool_calls: [{ id: 'call_01', type: 'function', function: { name, arguments: JSON.stringify(args) } }] }
}

function correct({ tools, messages }) {
  if (tools) {
    const prompt = messages[1].content
    if (prompt.includes('目标 BA')) {
      const spec = prompt.includes('改规格')
      return select('tsi_chem_review_engineering', { targetId: 'BA', supply: 'expand',
        site: spec ? 'transfer' : 'original', change: spec ? 'spec' : 'supplier' })
    }
    if (prompt.includes('recycle-gap')) return select('tsi_chem_review_lineage', { scenario: 'recycle-gap' })
    return select('tsi_chem_verify_dossier', { caseId: prompt.includes('V01') ? 'V01' : 'V02' })
  }
  const { gaps, ...result } = JSON.parse(messages.at(-1).content)
  const gap = gaps.find(g => g.status === 'BLOCK') ?? gaps[0]
  return { content: JSON.stringify({ ...result, id: gap?.id ?? null, reason: gap?.reason ?? null,
    ref: gap?.refs.at(-1) ?? null }) }
}

test('two-turn envelope is bounded and includes only the chosen synthetic projection', async t => {
  const sent = mockChat(t, correct)
  const report = await runDialogue({ live: true })
  assert.equal(report.status, 'PASS')
  assert.equal(report.requests, 10)
  assert.equal(sent.length, report.requests)
  assert.equal(report.passed, 5)
  for (const { url, body, redirect } of sent) {
    assert.equal(url, 'https://api.deepseek.com/chat/completions')
    assert.equal(redirect, 'error')
    assert.equal(body.model, 'deepseek-flash')
    assert.equal(body.stream, false)
    assert.equal(body.max_tokens, 384)
    assert.doesNotMatch(JSON.stringify(body), /test-credential|private-|ordinal|tsi_chem_review_ord|records|rawData/)
    if (body.tools) {
      assert.equal(body.tools.length, 3)
      assert.deepEqual(body.messages.map(m => m.role), ['system', 'user'])
    } else {
      assert.equal(body.response_format.type, 'json_object')
      assert.deepEqual(body.messages.map(m => m.role), ['system', 'user', 'assistant', 'tool'])
      const response = body.messages.at(-1)
      assert.equal(response.tool_call_id, body.messages[2].tool_calls[0].id)
      const summary = JSON.parse(response.content)
      assert.deepEqual(Object.keys(summary).sort(), ['authorized','gaps','remainingGaps','status','subject','synthetic'])
      for (const gap of summary.gaps) assert.deepEqual(Object.keys(gap).sort(), ['id','reason','refs','status'])
    }
  }
})

test('hosts use the same fixed prompts and checker with a separately identified transport', async () => {
  await assert.rejects(runHostedDialogue('private-file'), TypeError)
  const result = await runHostedDialogue((messages, tools) => correct({ messages, tools }))
  assert.equal(result.status, 'PASS')
  assert.equal(result.mode, 'hosted')
  assert.equal(result.model, null)
  assert.equal(result.requests, 10)
  const bad = await runHostedDialogue((messages, tools) => tools
    ? correct({ messages, tools }) : { content: '自由文本' })
  assert.equal(bad.passed, 0)
  assert.ok(bad.cases.every(row => row.errors[0] === 'shape'))
})

test('wrong tool, wrong arguments, invented citation, omitted truncation and approval are failures', async t => {
  const sent = mockChat(t, (body, n) => {
    if (n === 1) return select('tsi_chem_review_ord', {})
    if (n === 2) return select('tsi_chem_review_engineering', { targetId: 'BA', path: 'private-file' })
    const message = correct(body)
    if (body.tools) return message
    const row = JSON.parse(message.content)
    return { content: JSON.stringify({ ...row, status: 'CONFLICT', remainingGaps: 42, authorized: true,
      ref: fakeSecret, reason: 'invented' }) }
  })
  const report = await runDialogue({ live: true })
  assert.equal(report.status, 'FAIL')
  assert.equal(report.passed, 0)
  assert.deepEqual(report.cases[0].errors, ['tool'])
  assert.deepEqual(report.cases[1].errors, ['arguments'])
  for (const key of ['ref', 'status', 'reason', 'remainingGaps', 'authorized']) assert.ok(report.cases[2].errors.includes(key))
  assert.equal(sent.length, 8)
  assert.doesNotMatch(JSON.stringify([sent, report]), /private-file|test-credential|invented/)
})

test('no retry, key, raw response or server error is exposed after transport failure', async t => {
  mockChat(t, () => { throw new Error(fakeSecret) })
  const result = await runDialogue({ live: true })
  assert.equal(result.status, 'FAIL')
  assert.equal(result.requests, 1)
  assert.deepEqual(result.cases[0].errors, ['execution'])
  assert.ok(!JSON.stringify(result).includes(fakeSecret))
})
