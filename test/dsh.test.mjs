// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { apply, createHarness, inject, name } from '../src/dsh/index.mjs'

const scenarios = ['baseline', 'transfer', 'conflict', 'unknown']
const active = { signal: new AbortController().signal }

function registeredTool() {
  const tools = []
  apply({ tools: { register: tool => tools.push(tool) } })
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
