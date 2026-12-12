// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, createHarness, inject, name } from '../src/dsh/index.mjs'

const scenarios = ['baseline', 'transfer', 'conflict', 'unknown']
const active = { signal: new AbortController().signal }

function mount(summaryPath) {
  const tools = []
  const original = process.env.TSI_ORD_SUMMARY
  try {
    if (summaryPath === undefined) delete process.env.TSI_ORD_SUMMARY
    else process.env.TSI_ORD_SUMMARY = summaryPath
    apply({ tools: { register: tool => tools.push(tool) } })
    return tools
  } finally {
    if (original === undefined) delete process.env.TSI_ORD_SUMMARY
    else process.env.TSI_ORD_SUMMARY = original
  }
}

function registeredTool() {
  const tools = mount()
  assert.equal(tools.length, 1)
  return tools[0]
}

test('the package patch mounts the exported Cordis plugin and exposes just the demo', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const patch = readFileSync(new URL('../' + pkg.dsh.bundle.patch, import.meta.url), 'utf8')
  assert.equal(pkg.name, name)
  assert.ok(patch.split(/\r?\n/).some(line => line.trim() === 'name: ' + name))
  assert.deepEqual(inject, ['tools'])
  const tool = registeredTool()
  assert.equal(tool.name, 'tsi_chem_review_demo')
  assert.equal(tool.parameters.additionalProperties, false)
  assert.deepEqual(tool.parameters.properties.scenario.enum, scenarios)
  assert.deepEqual(tool.parameters.required, ['scenario'])
})

test('native rendering and programmatic values preserve the same synthetic report', async () => {
  const tool = registeredTool()
  for (const scenario of scenarios) {
    const args = Object.freeze({ scenario })
    const value = await tool.execute(args, active)
    assert.equal(value.scenario, scenario)
    assert.equal(value.authorized, false)
    assert.equal(value.synthetic, true)
    assert.deepEqual(value, createHarness().demo(scenario))
    assert.deepEqual(tool.output.render(args, value), [{ type: 'text', text: JSON.stringify(value) }])
    assert.deepEqual(JSON.parse(JSON.stringify(value)), value)
  }
})

test('raw invocations reject non-demo arguments without echoing their contents', async () => {
  const tool = registeredTool()
  for (const args of [null, [], {}, 'baseline', { scenario: null }, { scenario: '../secret' },
    { scenario: 'baseline', path: 'secret' }, Object.create({ scenario: 'baseline' })]) {
    await assert.rejects(tool.execute(args, active), {
      name: 'TypeError', message: 'Expected only a built-in demo scenario.',
    })
  }
})

test('cancelled calls do not dispatch', async () => {
  await assert.rejects(registeredTool().execute({ scenario: 'baseline' },
    { signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('untrusted, missing or oversized summaries disable only ORD and keep host paths private', t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const dir = mkdtempSync(join(tmpdir(), 'tsi-summary-'))
  const invalid = ['relative-secret.json', dir, join(dir, 'missing-secret.json')]
  for (const data of ['', 'not json', 'x'.repeat(32 * 1024 + 1),
    JSON.stringify({ contract: 'tsi.ord.summary/1', counts: { rows: 750 }, synthetic: false, authorized: false })]) {
    const path = join(dir, 'secret-' + invalid.length + '.json')
    writeFileSync(path, data)
    t.after(() => unlinkSync(path))
    invalid.push(path)
  }
  t.after(() => rmdirSync(dir))
  for (const path of invalid) {
    assert.deepEqual(mount(path).map(tool => tool.name), ['tsi_chem_review_demo'])
  }
  assert.equal(warn.mock.callCount(), invalid.length)
  for (const call of warn.mock.calls) {
    assert.deepEqual(call.arguments, ['TSI ORD summary unavailable or unverified. ORD tool disabled.'])
  }
})

const summaryPath = process.env.TSI_ORD_SUMMARY
test('verified external ORD summary is loaded once and exposed without tool arguments',
  { skip: !summaryPath && 'Set TSI_ORD_SUMMARY to the local output of the pinned ORD import' }, async t => {
    const expected = JSON.parse(readFileSync(summaryPath, 'utf8'))
    const dir = mkdtempSync(join(tmpdir(), 'tsi-verified-'))
    t.after(() => rmdirSync(dir))
    const copy = join(dir, 'summary.json')
    writeFileSync(copy, readFileSync(summaryPath))
    const tools = mount(copy)
    unlinkSync(copy)
    assert.deepEqual(tools.map(tool => tool.name), ['tsi_chem_review_demo', 'tsi_chem_review_ord'])
    const tool = tools[1]
    const value = await tool.execute({}, active)
    assert.deepEqual(value, expected)
    assert.equal(value.synthetic, false)
    assert.equal(value.authorized, false)
    assert.equal(value.counts.rows, 750)
    assert.deepEqual(JSON.parse(tool.output.render({}, value)[0].text), expected)
    value.counts.rows = 1
    assert.deepEqual(await tool.execute({}, active), expected)
    for (const args of [null, [], 'secret', { path: 'secret' }, { row: 3 }]) {
      await assert.rejects(tool.execute(args, active), {
        name: 'TypeError', message: 'Expected an empty argument object.',
      })
    }
    await assert.rejects(tool.execute({}, { signal: AbortSignal.abort() }), { name: 'AbortError' })
  })
