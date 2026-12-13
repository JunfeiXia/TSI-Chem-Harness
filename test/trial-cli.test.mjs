// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createContext, runInContext } from 'node:vm'
import { trialPilot, assistChange, controlTrial } from '../src/index.mjs'
import { issue } from '../src/core/trial-design.mjs'
import { renderTrialReport } from '../src/workbench/trial-report.mjs'

test('paid pilot requires opt-in and reserves a new file before the six fixed requests', t => {
  const root = mkdtempSync(join(tmpdir(), 'tsi-trial-live-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const output = join(root, 'receipts.json')
  assert.equal(run('assist', output).status, 2)
  assert.equal(run('assist', output, '--live').status, 2)
  const script = `globalThis.fetch=async()=>{ console.log("request"); return { ok:false } }
    process.argv.splice(1,0,"trial")
    await import("./src/trial-cli.mjs")`
  function launch() {
    return spawnSync(process.execPath, ['--input-type=module', '-e', script, 'assist', output, '--live'],
      { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8',
        env: { ...process.env, DEEPSEEK_API_KEY: 'test-only' } })
  }
  const first = launch()
  assert.equal(first.status, 1, first.stderr)
  assert.equal(first.stdout.match(/request/g).length, 6)
  assert.deepEqual(read(output).map(r => r.caseId), trialPilot())
  assert.ok(read(output).every(r => r.source === 'fallback'))
  const again = launch()
  assert.equal(again.status, 2)
  assert.equal(again.stdout, '')
})

function run(...args) {
  return spawnSync(process.execPath, [fileURLToPath(new URL('../src/trial-cli.mjs', import.meta.url)), ...args],
    { encoding: 'utf8', env: { ...process.env, DEEPSEEK_API_KEY: '' } })
}
function parse(...args) {
  const res = run(...args)
  assert.equal(res.status, 0, res.stderr)
  return JSON.parse(res.stdout)
}
const read = file => JSON.parse(readFileSync(file, 'utf8'))

test('trial CLI creates isolated folders, collects only matching returns and reports no partial effect', t => {
  const root = mkdtempSync(join(tmpdir(), 'tsi-trial-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = join(root, 'round')
  const receipts = join(root, 'briefs.json')
  const file = join(root, 'vote.json')
  const out = join(root, 'report')
  const briefs = trialPilot().map(assistChange)
  writeFileSync(receipts, JSON.stringify(briefs))
  const result = parse('init', store, receipts)
  assert.equal(result.forms, 24)
  const plan = read(join(store, 'private.json'))
  const [{ packet, reviewer }] = issue(plan)
  const answer = { code: packet.code, reviewer, status: 'REVIEWABLE', unresolved: [], blocks: [],
    refs: [packet.facts[0].ref], confidence: 3, elapsedMs: 12000 }
  writeFileSync(file, JSON.stringify(answer))
  assert.equal(parse('submit', store, file).accepted, 1)
  const report = parse('report', store, out)
  assert.equal(report.returned.count, 1)
  assert.equal(report.outcome, null)
  const html = readFileSync(join(out, 'report.html'), 'utf8')
  for (const token of [plan.secret, packet.code, reviewer, 'private.json']) assert.ok(!html.includes(token))
  assert.equal(read(join(out, 'score.json')).digest, report.digest)
  assert.equal(html, renderTrialReport(read(join(out, 'score.json'))))
  assert.match(html, /script-src 'sha256-/)
  assert.doesNotMatch(html, /fetch\(|<script src=/)
  briefs[0].summary = 'untrusted'
  writeFileSync(receipts, JSON.stringify(briefs))
  for (const args of [['submit', store, file], ['init', store, '--pilot'], ['report', store, out],
    ['init', join(root, 'new'), receipts], ['demo', out, 'untrusted']]) {
    const result = run(...args)
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
    assert.doesNotMatch(result.stderr, /untrusted|tsi-trial-test-/)
  }
})

test('control report renders each slice offline without exposing individual votes', () => {
  const result = controlTrial()
  const html = renderTrialReport(result)
  const nodes = { '#trial-size': {}, '#trial-results': {}, '#trial-list': {},
    '#trial-slice': { value: '', addEventListener(event, fn) { this[event] = fn } } }
  const root = { querySelector: id => nodes[id] }
  runInContext(html.match(/<script>([\s\S]+)<\/script>/)[1],
    createContext({ document: { querySelector: () => root } }))
  assert.match(root.innerHTML, /脚本校验/)
  for (const [name, groups] of Object.entries(result.groups)) {
    for (const [key, group] of Object.entries(groups)) {
      nodes['#trial-slice'].value = name + '/' + key
      nodes['#trial-slice'].change()
      assert.equal(nodes['#trial-size'].textContent, group.cases + ' 例')
      assert.equal(nodes['#trial-list'].innerHTML.match(/<details>/g).length, group.cases)
      assert.ok(nodes['#trial-results'].innerHTML.includes('相同 ' + group.cases))
    }
  }
  assert.doesNotMatch(html, /"reviewer"|"secret"|"code"|"elapsedMs"/)
})
