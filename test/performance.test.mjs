// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runPerformance } from '../tools/evaluation/performance.mjs'
import { fingerprint } from '../src/core/transfer.mjs'

const cli = fileURLToPath(new URL('../tools/evaluation/performance.mjs', import.meta.url))
const small = { samples: 14, warmup: 2, workers: 2 }
const flags = ['--samples', '14', '--warmup', '2', '--workers', '2']
const groups = ['K.supplier', 'K.equipment', 'K.line', 'K.compound', 'T.R1', 'T.R2', 'T.R3']

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'tsi-perf-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  return {
    run: (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', windowsHide: true }),
    read: name => JSON.parse(readFileSync(join(cwd, name), 'utf8')),
    save(name, data) {
      const path = join(cwd, name)
      writeFileSync(path, JSON.stringify(data))
      return path
    }
  }
}

function checkReport(report, config) {
  const { digest, ...body } = report
  assert.equal(digest, fingerprint(body))
  assert.equal(report.contract, 'tsi.performance/1')
  assert.equal(report.synthetic, true)
  assert.equal(report.authorized, false)
  assert.equal(report.humanEvaluation, null)
  assert.equal(report.simulatedReview, null)
  assert.deepEqual(report.config, config)
  assert.doesNotMatch(JSON.stringify(report), /"hostname"|"path"|"before"|"after"|"reviewer"|"K001"|"T001"/)
  for (const key of ['resultDigest', 'machineDigest', 'runnerDigest', 'suiteDigest']) {
    assert.match(report[key], /^[a-f0-9]{64}$/)
  }
  for (const mode of ['serial', 'parallel']) {
    const run = report[mode]
    assert.equal(run.resultDigest, report.resultDigest)
    assert.equal(run.samples, config.samples)
    assert.equal(run.workerSamples.length, mode === 'serial' ? 1 : config.workers)
    assert.equal(run.workerSamples.reduce((a, b) => a + b), config.samples)
    assert.ok(run.workerSamples.every(n => n > 0))
    assert.ok(run.rssPeakMiB > 0 && run.elapsedMs >= run.latencyMs.max)
    assert.equal(run.opsPerSecond, 1000 * config.samples / run.elapsedMs)
    assert.deepEqual(Object.keys(run.groups), groups)
    for (const [i, group] of groups.entries()) {
      assert.equal(run.groups[group].samples, Math.ceil((config.samples - i) / groups.length))
    }
    for (const { latencyMs } of [run, ...Object.values(run.groups)]) {
      const { p50, p95, p99, max } = latencyMs
      assert.ok(0 < p50 && p50 <= p95 && p95 <= p99 && p99 <= max)
    }
  }
}

test('serial and independent worker threads reproduce all public strata across deck boundaries', async () => {
  const config = { samples: 128, workers: 3, warmup: 1 }
  const report = await runPerformance(config)
  checkReport(report, config)
  assert.deepEqual(report.parallel.workerSamples, [43, 43, 42])
  assert.equal(report.status, 'PASS')
  assert.equal(report.thresholds, 'NOT_TESTED')
  assert.equal(report.comparison.status, 'NOT_TESTED')
})

test('only intact history from this host, workload, engine, schedule and runner is comparable', async t => {
  const { save } = workspace(t)
  const report = await runPerformance(small)
  const baseline = save('baseline', report)
  const current = await runPerformance({ ...small, baseline, maxRegressionPct: 20 })
  checkReport(current, small)
  assert.equal(current.comparison.baselineDigest, report.digest)
  assert.equal(current.resultDigest, report.resultDigest)
  const regressions = []
  for (const mode of ['serial', 'parallel']) {
    const delta = current.comparison[mode]
    if (delta.p95Pct > 20) regressions.push(mode + '.p95.regression')
    if (delta.throughputPct < -20) regressions.push(mode + '.throughput.regression')
    if (delta.rssPct > 20) regressions.push(mode + '.rss.regression')
    for (const key of groups) if (delta.groupP95Pct[key] > 20) regressions.push(mode + '.' + key + '.regression')
  }
  assert.deepEqual(current.failures, regressions)
  assert.equal(current.comparison.status, regressions.length ? 'FAIL' : 'PASS')
  assert.equal(current.status, current.comparison.status)
  for (const config of [{ samples: 15 }, { workers: 3 }, { warmup: 0 }]) {
    await assert.rejects(runPerformance({ ...small, baseline, ...config }))
  }
  for (const edit of [
    body => { body.machineDigest = 'a'.repeat(64) },
    body => { body.runnerDigest = 'b'.repeat(64) },
    body => { body.suiteDigest = 'c'.repeat(64) },
    body => { body.serial.version = 'different' },
    body => { body.parallel.workerSamples = [14, 0] },
    body => { body.parallel.latencyMs.p95 = -1 },
    body => { body.serial.opsPerSecond *= 2 },
    body => { body.serial.groups['T.R1'].samples = 0 },
    body => { body.parallel.resultDigest = 'd'.repeat(64) },
    body => { body.status = 'FAIL' },
    body => { body.authorized = true }
  ]) {
    const { digest, ...body } = structuredClone(report)
    edit(body)
    const forged = save('forged', { ...body, digest: fingerprint(body) })
    await assert.rejects(runPerformance({ ...small, baseline: forged }))
  }
  const tampered = save('tampered', { ...report, digest: 'e'.repeat(64) })
  await assert.rejects(runPerformance({ ...small, baseline: tampered }))
})

test('invalid loads, thresholds and non-data options are rejected before worker dispatch', async () => {
  let touched = false
  for (const args of [null, [], { samples: 6 }, { samples: 12601 }, { samples: '14' },
    { warmup: -1 }, { warmup: 253 }, { workers: 1 }, { workers: 9 }, { workers: 2.5 },
    { samples: 7, workers: 8 }, { baseline: '' }, { maxRegressionPct: 10 }, { maxP95Ms: 0 },
    { maxRssMiB: Infinity }, { minOps: NaN }, { unknown: true }, { live: true },
    { get workers() { touched = true; return 2 } }]) {
    await assert.rejects(runPerformance(args))
  }
  assert.equal(touched, false)
})

test('CLI writes new reports only, exits 1 on failed limits and 2 on unsafe or incompatible inputs', t => {
  const { run, read } = workspace(t)
  const success = run(...flags, '--min-ops', '0.00001', '--out', 'baseline.json')
  assert.equal(success.status, 0, success.stderr)
  assert.equal(success.stdout + success.stderr, '')
  const baseline = read('baseline.json')
  assert.equal(baseline.thresholds, 'PASS')
  const failure = run(...flags, '--baseline', 'baseline.json', '--max-p95-ms', '0.000001',
    '--min-ops', '999999999', '--max-rss-mib', '0.000001')
  assert.equal(failure.status, 1, failure.stderr)
  const failed = JSON.parse(failure.stdout)
  checkReport(failed, small)
  assert.equal(failed.status, 'FAIL')
  assert.equal(failed.thresholds, 'FAIL')
  for (const mode of ['serial', 'parallel']) for (const key of ['p95', 'throughput', 'rss']) {
    assert.ok(failed.failures.includes(mode + '.' + key))
  }
  for (const args of [[...flags, '--out', 'baseline.json'], ['--samples', '7', '--baseline', 'baseline.json'],
    ['--samples', '14', '--samples', '7'], ['--workers', '2.5'], ['--baseline', 'sensitive-path'],
    ['--samples'], ['--live', 'sensitive-path']]) {
    const error = run(...args)
    assert.equal(error.status, 2)
    assert.equal(error.stdout, '')
    assert.doesNotMatch(error.stderr, /tsi-perf-|sensitive-path|baseline\.json|node:/)
  }
  assert.deepEqual(read('baseline.json'), baseline)
})
