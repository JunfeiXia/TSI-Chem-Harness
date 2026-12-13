// SPDX-License-Identifier: Apache-2.0
import { readFileSync, writeFileSync } from 'node:fs'
import { arch, availableParallelism, cpus, hostname, platform, release, totalmem } from 'node:os'
import { performance } from 'node:perf_hooks'
import { isDeepStrictEqual, types } from 'node:util'
import { isMainThread, parentPort, threadId, Worker, workerData } from 'node:worker_threads'
import { readCommandFile } from '../../src/core/intake-file.mjs'
import { rankPair } from '../../src/core/ranking.mjs'
import { fingerprint } from '../../src/core/transfer.mjs'
import { challengeCases } from '../../src/providers/challenge.mjs'
import { trialCases } from '../../src/providers/trial.mjs'

const contract = 'tsi.performance/1'
const modes = ['serial', 'parallel']
const strata = ['K.supplier', 'K.equipment', 'K.line', 'K.compound', 'T.R1', 'T.R2', 'T.R3']
const flags = { '--samples': 'samples', '--warmup': 'warmup', '--workers': 'workers',
  '--max-p95-ms': 'maxP95Ms', '--min-ops': 'minOps', '--max-rss-mib': 'maxRssMiB',
  '--max-regression-pct': 'maxRegressionPct', '--baseline': 'baseline', '--out': 'out' }
const check = ok => { if (!ok) throw new Error('Invalid performance run') }
const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max
const positive = n => Number.isFinite(n) && n > 0
const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const rss = () => process.memoryUsage.rss() / 1048576
const countFor = (n, i, stride) => Math.ceil((n - i) / stride)
const mapKeys = (keys, fn) => Object.fromEntries(keys.map((key, i) => [key, fn(key, i)]))

function options(input) {
  check(input && typeof input === 'object' && !types.isProxy(input) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(input)))
  const args = {}
  for (const key of Reflect.ownKeys(input)) {
    const prop = Object.getOwnPropertyDescriptor(input, key)
    check(Object.values(flags).includes(key) && key !== 'out' && prop.enumerable && Object.hasOwn(prop, 'value'))
    const value = prop.value
    if (key === 'baseline') check(typeof value === 'string' && value.trim())
    else check(Number.isFinite(value))
    args[key] = value
  }
  const { samples = 126, warmup = 14, workers = 2, baseline, maxRegressionPct = 20 } = args
  check(integer(samples, 7, 12600) && integer(warmup, 0, 252) && integer(workers, 2, Math.min(8, samples)))
  check((baseline || args.maxRegressionPct === undefined) && maxRegressionPct >= 0 && maxRegressionPct <= 1000)
  const limits = { maxRegressionPct: baseline ? maxRegressionPct : null }
  for (const key of ['maxP95Ms', 'minOps', 'maxRssMiB']) {
    check(args[key] === undefined || positive(args[key]))
    limits[key] = args[key] ?? null
  }
  return { config: { samples, warmup, workers }, limits, baseline }
}

// Interleave all seven public strata. Every prefix of length >= 7 covers
// every stratum and every complete cycle covers each of the 126 inputs once.
function workload() {
  const groups = Map.groupBy([...challengeCases(), ...trialCases()], row =>
    row.group ? 'K.' + row.group : 'T.' + row.route)
  check(groups.size === strata.length && strata.every(key => groups.get(key)?.length === 18))
  const refs = doc => Object.values(doc.tables).flat().map(r => r.ref)
  const deck = Array.from({ length: 126 }, (_, i) => {
    const group = strata[i % strata.length]
    const { id, before, after, expected } = groups.get(group)[Math.floor(i / strata.length)]
    return { id, group, before, after, status: expected.status, blocks: expected.blocks,
      unresolved: expected.unresolved, refs: [...new Set([...refs(before), ...refs(after)])].sort() }
  })
  check(new Set(deck.map(row => row.id)).size === deck.length)
  return deck
}

function operation(row) {
  const start = performance.now()
  const report = rankPair(row.before, row.after)
  const ms = performance.now() - start
  const { digest: result, ...body } = report
  check(positive(ms) && report.contract === 'tsi.ranking/1' && report.synthetic === true &&
    report.authorized === false && report.source === 'local' && report.assistDigest === null &&
    !report.failure && report.status === row.status && isDeepStrictEqual(report.blocks, row.blocks) &&
    isDeepStrictEqual(report.unresolved, row.unresolved) && result === fingerprint(body) &&
    isDeepStrictEqual(report.ranked.map(r => r.ref).sort(), row.refs))
  return { ms, result, version: report.version, knowledgeDigest: report.knowledgeDigest }
}

function warm(deck, config) {
  for (let i = 0; i < config.warmup; i++) operation(deck[i % deck.length])
}

function batch(deck, config, offset, stride) {
  const rows = []
  let peak = rss()
  for (let i = offset; i < config.samples; i += stride) {
    rows.push({ i, ...operation(deck[i % deck.length]) })
    peak = Math.max(peak, rss())
  }
  return { threadId, rows, peak }
}

// Each worker owns its own deck, JIT and warm-up. No file paths, user
// records, adapters or credentials are sent through the worker protocol.
function runWorker({ config, offset }) {
  check(isDeepStrictEqual(options(config).config, config) && integer(offset, 0, config.workers - 1))
  const deck = workload()
  const suiteDigest = fingerprint(deck)
  warm(deck, config)
  parentPort.once('message', command => {
    check(command === 'start')
    const result = batch(deck, config, offset, config.workers)
    check(fingerprint(deck) === suiteDigest)
    parentPort.postMessage({ type: 'done', ...result })
  })
  parentPort.postMessage({ type: 'ready', suiteDigest })
}

async function parallel(config, suiteDigest) {
  const pool = []
  let timer
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Performance timeout')), 180000)
      const batches = []
      let ready = 0, finished = 0, exited = 0, start, elapsedMs
      for (let offset = 0; offset < config.workers; offset++) {
        const worker = new Worker(new URL(import.meta.url), {
          workerData: { contract, config, offset }, env: {}, execArgv: []
        })
        pool.push(worker)
        let stage = 'loading'
        worker.once('error', reject)
        worker.once('messageerror', reject)
        worker.on('message', msg => {
          try {
            if (msg.type === 'ready') {
              check(stage === 'loading' && msg.suiteDigest === suiteDigest)
              stage = 'ready'
              if (++ready === config.workers) {
                start = performance.now()
                for (const participant of pool) participant.postMessage('start')
              }
            } else {
              check(msg.type === 'done' && stage === 'ready' && ready === config.workers &&
                msg.threadId === worker.threadId)
              stage = 'done'
              batches[offset] = msg
              if (++finished === config.workers) elapsedMs = performance.now() - start
            }
          } catch (error) { reject(error) }
        })
        worker.once('exit', code => {
          if (code !== 0 || stage !== 'done') reject(new Error('Performance worker failed'))
          else if (++exited === config.workers) resolve({ batches, elapsedMs })
        })
      }
    })
  } finally {
    clearTimeout(timer)
    await Promise.allSettled(pool.map(worker => worker.terminate()))
  }
}

function latency(rows) {
  const times = rows.map(r => r.ms).sort((a, b) => a - b)
  const at = pct => times[Math.ceil(times.length * pct / 100) - 1]
  return { p50: at(50), p95: at(95), p99: at(99), max: times.at(-1) }
}

function summarize(deck, { samples }, batches, elapsedMs) {
  check(positive(elapsedMs) && new Set(batches.map(b => b.threadId)).size === batches.length)
  const ordered = Array(samples)
  for (const [offset, part] of batches.entries()) {
    check(positive(part.peak) && part.rows.length === countFor(samples, offset, batches.length))
    for (const [n, row] of part.rows.entries()) {
      check(row.i === n * batches.length + offset && positive(row.ms) && digest(row.result))
      ordered[row.i] = row
    }
  }
  const { version, knowledgeDigest } = ordered[0]
  check(typeof version === 'string' && version && digest(knowledgeDigest))
  const results = new Map()
  const groups = Map.groupBy(ordered, row => deck[row.i % deck.length].group)
  for (const row of ordered) {
    const { id } = deck[row.i % deck.length]
    check(row.version === version && row.knowledgeDigest === knowledgeDigest &&
      (!results.has(id) || results.get(id) === row.result))
    results.set(id, row.result)
  }
  return { version, knowledgeDigest, samples, workerSamples: batches.map(part => part.rows.length),
    elapsedMs, opsPerSecond: samples * 1000 / elapsedMs,
    rssPeakMiB: Math.max(...batches.map(part => part.peak)), latencyMs: latency(ordered),
    groups: mapKeys(strata, key => ({ samples: groups.get(key).length, latencyMs: latency(groups.get(key)) })),
    resultDigest: fingerprint(ordered.map(row => [deck[row.i % deck.length].id, row.result])) }
}

function identity(config, suiteDigest) {
  const machineDigest = fingerprint([hostname(), platform(), arch(), release(), totalmem(),
    cpus().map(cpu => cpu.model), availableParallelism(), process.constrainedMemory()])
  const runnerDigest = fingerprint([readFileSync(new URL(import.meta.url), 'utf8'), process.execArgv,
    process.env.NODE_OPTIONS ?? '', process.versions.v8])
  return { contract, synthetic: true, authorized: false, evaluationMode: 'automated',
    humanEvaluation: null, simulatedReview: null, suite: 'public-KT', suiteDigest, config,
    node: process.version, availableParallelism: availableParallelism(), machineDigest, runnerDigest }
}

function validTimes(ms) {
  check([ms.p50, ms.p95, ms.p99, ms.max].every(positive) &&
    ms.p50 <= ms.p95 && ms.p95 <= ms.p99 && ms.p99 <= ms.max)
}

function history(path, binding) {
  const { digest: seal, ...body } = readCommandFile(path)
  check(fingerprint(body) === seal && body.status === 'PASS' &&
    Array.isArray(body.failures) && !body.failures.length &&
    ['PASS', 'NOT_TESTED'].includes(body.comparison.status) && digest(body.resultDigest))
  for (const key of Object.keys(binding)) check(isDeepStrictEqual(body[key], binding[key]))
  const { samples, workers } = binding.config
  const { maxP95Ms, minOps, maxRssMiB, maxRegressionPct } = body.limits
  check([maxP95Ms, minOps, maxRssMiB].every(value => value === null || positive(value)))
  check(body.thresholds === ([maxP95Ms, minOps, maxRssMiB].every(v => v === null) ? 'NOT_TESTED' : 'PASS'))
  if (body.comparison.status === 'NOT_TESTED') check(maxRegressionPct === null)
  else check(digest(body.comparison.baselineDigest) && Number.isFinite(maxRegressionPct) &&
    maxRegressionPct >= 0 && maxRegressionPct <= 1000)
  for (const key of modes) {
    const old = body[key]
    const stride = key === 'serial' ? 1 : workers
    check(old.resultDigest === body.resultDigest && old.version === body.version &&
      old.knowledgeDigest === body.knowledgeDigest && old.samples === samples &&
      isDeepStrictEqual(old.workerSamples, Array.from({ length: stride }, (_, i) => countFor(samples, i, stride))) &&
      positive(old.elapsedMs) && positive(old.rssPeakMiB) && positive(old.opsPerSecond) &&
      old.opsPerSecond === 1000 * samples / old.elapsedMs)
    validTimes(old.latencyMs)
    check(old.latencyMs.max <= old.elapsedMs && (maxP95Ms === null || old.latencyMs.p95 <= maxP95Ms) &&
      (minOps === null || old.opsPerSecond >= minOps) && (maxRssMiB === null || old.rssPeakMiB <= maxRssMiB))
    check(isDeepStrictEqual(Object.keys(old.groups).sort(), strata.toSorted()) &&
      Math.max(...strata.map(group => old.groups[group].latencyMs.max)) === old.latencyMs.max)
    if (body.comparison.status === 'PASS') {
      const change = body.comparison[key]
      check([change.p95Pct, change.rssPct, -change.throughputPct, ...strata.map(k => change.groupP95Pct[k])]
        .every(pct => Number.isFinite(pct) && pct <= maxRegressionPct))
    }
    for (const [i, group] of strata.entries()) {
      const slice = old.groups[group]
      check(slice.samples === countFor(samples, i, strata.length))
      validTimes(slice.latencyMs)
      check(slice.latencyMs.max <= old.latencyMs.max)
    }
  }
  return { ...body, digest: seal }
}

function evaluate(binding, results, limits, baseline) {
  const failures = []
  const comparison = baseline ? { status: 'PASS', baselineDigest: baseline.digest } : { status: 'NOT_TESTED' }
  const { version, knowledgeDigest, resultDigest } = results.serial
  check(resultDigest === results.parallel.resultDigest && (!baseline || baseline.resultDigest === resultDigest) &&
    version === results.parallel.version && knowledgeDigest === results.parallel.knowledgeDigest)
  for (const mode of modes) {
    const run = results[mode]
    if (baseline) {
      const old = baseline[mode]
      check(old.version === run.version && old.knowledgeDigest === run.knowledgeDigest)
      const change = (key, now, prior, direction = 1) => {
        const pct = 100 * (now - prior) / prior
        check(Number.isFinite(pct))
        if (direction * pct > limits.maxRegressionPct) failures.push(mode + '.' + key + '.regression')
        return pct
      }
      comparison[mode] = {
        p95Pct: change('p95', run.latencyMs.p95, old.latencyMs.p95),
        throughputPct: change('throughput', run.opsPerSecond, old.opsPerSecond, -1),
        rssPct: change('rss', run.rssPeakMiB, old.rssPeakMiB),
        groupP95Pct: mapKeys(strata, group => change(group, run.groups[group].latencyMs.p95,
          old.groups[group].latencyMs.p95))
      }
    }
    if (limits.maxP95Ms !== null && run.latencyMs.p95 > limits.maxP95Ms) failures.push(mode + '.p95')
    if (limits.minOps !== null && run.opsPerSecond < limits.minOps) failures.push(mode + '.throughput')
    if (limits.maxRssMiB !== null && run.rssPeakMiB > limits.maxRssMiB) failures.push(mode + '.rss')
  }
  if (baseline && failures.some(s => s.endsWith('.regression'))) comparison.status = 'FAIL'
  const tested = [limits.maxP95Ms, limits.minOps, limits.maxRssMiB].some(value => value !== null)
  const thresholds = !tested ? 'NOT_TESTED' : failures.some(s => !s.endsWith('.regression')) ? 'FAIL' : 'PASS'
  const body = { ...binding, version, knowledgeDigest, ...results, resultDigest, limits, thresholds, comparison, failures,
    status: failures.length ? 'FAIL' : 'PASS' }
  return { ...body, digest: fingerprint(body) }
}

export async function runPerformance(input = {}) {
  const { config, limits, baseline: path } = options(input)
  const deck = workload()
  const binding = identity(config, fingerprint(deck))
  const baseline = path ? history(path, binding) : null
  warm(deck, config)
  const start = performance.now()
  const one = batch(deck, config, 0, 1)
  check(fingerprint(deck) === binding.suiteDigest)
  const serial = summarize(deck, config, [one], performance.now() - start)
  const { batches, elapsedMs } = await parallel(config, binding.suiteDigest)
  const many = summarize(deck, config, batches, elapsedMs)
  return evaluate(binding, { serial, parallel: many }, limits, baseline)
}

function parse(argv) {
  check(argv.length % 2 === 0)
  const args = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i], value = argv[i + 1]
    check(Object.hasOwn(flags, flag) && !Object.hasOwn(args, flags[flag]))
    if (['--baseline', '--out'].includes(flag)) {
      check(value.trim() && !value.startsWith('--'))
      args[flags[flag]] = value
    } else {
      check(/^(0|[1-9]\d*)(\.\d+)?$/.test(value))
      args[flags[flag]] = Number(value)
    }
  }
  return args
}

if (!isMainThread && workerData?.contract === contract) {
  runWorker(workerData)
} else if (import.meta.main) {
  try {
    const { out, ...args } = parse(process.argv.slice(2))
    const report = await runPerformance(args)
    const json = JSON.stringify(report, null, 2) + '\n'
    if (out) writeFileSync(out, json, { flag: 'wx', mode: 0o600 })
    else process.stdout.write(json)
    if (report.status === 'FAIL') process.exitCode = 1
  } catch {
    console.error('Performance run failed. Check options, compatible baseline and unused output file.')
    process.exitCode = 2
  }
}
