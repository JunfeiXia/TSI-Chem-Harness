// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { isDeepStrictEqual } from 'node:util'
import example from '../../src/providers/dossier-example.json' with { type: 'json' }
import { reviewDossier } from '../../src/intake.mjs'
import { rankPair } from '../../src/core/ranking.mjs'
import { fingerprint } from '../../src/core/transfer.mjs'

const maximum = 8 ** 5
const domains = { balance: 'process', equipment: 'equipment', supply: 'material', impurity: 'quality', compliance: 'compliance' }
const domain = id => domains[id.split('.')[0]]
const check = (ok, label) => { if (!ok) throw new Error(label) }
const same = (a, b, label) => check(isDeepStrictEqual(a, b), label)
const refs = input => Object.values(input.tables).flat().map(r => r.ref)
const sorted = xs => [...xs].sort()

// Independent expectations for the public E1 graph. No derived report,
// ranking, scope generator or other exercise's answer key is consulted.
function baseline() {
  const expected = new Map()
  const pass = (id, reason) => expected.set(id, ['PASS', reason])
  for (let n = 1; n <= 3; n++) {
    pass('supply.source.X' + n, 'source_verified')
    pass('supply.qualification.X' + n, 'scope_covered')
    pass('balance.step.T' + n, 'balanced')
    pass('equipment.fit.T' + n, 'volume_covered')
    pass('equipment.inspection.T' + n, 'scope_covered')
  }
  for (let n = 1; n <= 5; n++) pass('balance.allocation.B' + n, 'allocated')
  for (let n = 1; n <= 7; n++) pass('impurity.N' + n, 'contained')
  pass('compliance.scope', 'scope_covered')
  return expected
}

function scenario(code) {
  const after = structuredClone(example)
  const t = after.tables
  const [p, e, m, q, c] = Array.from({ length: 5 }, (_, i) => (code >> (3 * i)) & 7)
  const expected = baseline()
  const tags = new Set(['unitConversion'])
  const block = (id, reason) => expected.set(id, ['BLOCK', reason])
  const gap = (id, reason) => expected.set(id, ['UNKNOWN', reason])
  const partial = (id, reason) => expected.set(id, ['CONDITIONAL', reason])
  const stale = id => gap(id, 'scope_changed')
  const boundary = () => tags.add('boundary')
  const change = (row, fields) => Object.assign(row, fields)
  // A real equivalent-unit amendment in every pair, including code zero.
  change(t.uses[1], { amount: '10000', unit: 'mg' })
  if (p === 0) change(t.uses[2], { amount: '0.04', unit: 'kg' })
  if (p === 1 || p === 7) block('balance.step.T1', 'unbalanced_step')
  if (p === 1) t.steps[0].residue = '5.000001'
  if (p === 2 || p === 7) {
    t.uses[0].amount = '60.000001'
    if (p === 2) t.steps[0].residue = '5.000001'
    block('balance.allocation.B1', 'overdrawn_lot')
  }
  if (p === 3) {
    t.uses[0].amount = '59.999999'
    t.steps[0].residue = '4.999999'
    gap('balance.allocation.B1', 'unaccounted_remainder')
  }
  if (p === 4) {
    t.uses[0].amount = '35'
    t.uses.push({ ...t.uses[0], ref: 'N8', amount: '25' })
    expected.set('impurity.N8', ['PASS', 'contained'])
    tags.add('splitDraw')
  }
  if (p === 5) {
    t.sources[1].lot = t.uses[3].lot = 'B8'
    expected.delete('balance.allocation.B2')
    expected.set('balance.allocation.B8', ['PASS', 'allocated'])
    stale('supply.qualification.X2')
    tags.add('lotChange')
  }
  if (p === 6) {
    t.scope[0].line = 'L2'
    for (const n of [1, 2, 3]) stale('equipment.inspection.T' + n)
    tags.add('lineChange')
  }
  // Changes on T1 propagate to T3. B2 affects T2 and T3. Moving the
  // line changes every step. No old proof is refreshed by the generator.
  const affected = p === 0 ? [] : p === 5 ? [2, 3] : p === 6 ? [1, 2, 3] : [1, 3]
  for (const n of affected) stale('equipment.fit.T' + n)
  if (affected.length) stale('compliance.scope')
  const fit = 'equipment.fit.T2'
  const inspection = 'equipment.inspection.T1'
  if (e === 1 || e === 2) {
    change(t.equipment[1], { min: e === 1 ? 2 : 4, max: e === 1 ? 4 : 6 })
    if (e === 2 && !affected.includes(2)) partial(fit, 'partial_volume')
    boundary()
  }
  if (e === 3) {
    change(t.equipment[1], { min: 4001, max: 6000, volumeUnit: 'mL' })
    if (!affected.includes(2)) block(fit, 'disjoint_volume')
  }
  if (e === 4) {
    t.inspections[0].until = '2026-10-31'
    if (p !== 6) gap(inspection, 'outside_or_missing_window')
    tags.add('expired')
  }
  if (e === 5) {
    t.inspections[0].state = 'withdrawn'
    if (p !== 6) gap(inspection, 'unverified_record')
    tags.add('withdrawn')
  }
  if (e === 6) {
    t.equipment.splice(1, 1)
    gap(fit, 'missing_capability')
    tags.add('missing')
  }
  if (e === 7) {
    t.inspections[0].state = 'rejected'
    if (p !== 6) block(inspection, 'explicit_rejection')
  }

  function proof(rows, variant, id, applicable, ref) {
    const first = rows[0]
    switch (variant) {
      case 1:
        change(first, { from: '2026-11-01', until: '2026-11-03' })
        boundary()
        break
      case 2:
        first.until = '2026-11-01'
        if (applicable) partial(id, 'incomplete_window')
        boundary()
        break
      case 3:
        first.until = '2026-10-31'
        if (applicable) gap(id, 'outside_or_missing_window')
        tags.add('expired')
        break
      case 4:
        first.state = 'withdrawn'
        if (applicable) gap(id, 'unverified_record')
        tags.add('withdrawn')
        break
      case 5:
        rows.shift()
        gap(id, 'missing_record')
        tags.add('missing')
        break
      case 6:
        first.state = 'rejected'
        if (applicable) block(id, 'explicit_rejection')
        break
      case 7:
        rows.push({ ...first, ref })
        if (applicable) gap(id, 'ambiguous_records')
        tags.add('duplicateProof')
    }
  }
  proof(t.supply, m, 'supply.qualification.X1', true, 'Z4')
  proof(t.compliance, c, 'compliance.scope', p === 0, 'J2')
  const receive = t.uses[6]
  const quality = 'impurity.N7'
  if (q === 1 || q === 2) {
    change(receive, q === 1 ? { low: '1', high: '2' } : { high: '1' })
    if (q === 2) partial(quality, 'partial_coverage')
    boundary()
  }
  if (q === 3) {
    change(receive, { low: '2.000001', high: '3' })
    block(quality, 'disjoint')
  }
  if (q === 4) { receive.method = 'M2'; block(quality, 'different_method') }
  if (q === 5) { receive.analyte = 'I2'; block(quality, 'different_material') }
  if (q === 6) {
    change(receive, { analyte: null, method: null, low: null, high: null })
    gap(quality, 'missing_assay_or_limits')
    tags.add('missing')
  }
  if (q === 7) {
    change(t.sources[2], { low: '4', high: '5' })
    for (const id of ['impurity.N2', quality]) block(id, 'disjoint')
  }
  return { after, expected, tags }
}

// A short branch-coverage prefix followed by an odd-stride permutation of
// all 8^5 real amendments. No synthetic ID or nonce is used for uniqueness.
const prefix = [0, 1, 2, 3, 4, 5, 6, 7, 8, 16, 24, 32, 40, 48, 56,
  ...[64, 512, 4096].flatMap(place => Array.from({ length: 7 }, (_, i) => (i + 1) * place))]
const order = [...new Set([...prefix, ...Array.from({ length: maximum }, (_, i) => (i * 20261) % maximum)])]

function validate(result, input, expected, beforeDigest) {
  const report = reviewDossier(input)
  const actual = new Map(report.findings.map(f => [f.id, [f.status, f.reason]]))
  same(actual, expected, 'finding mismatch')
  check(actual.size === report.findings.length, 'duplicate finding')
  const blocks = [], unresolved = []
  for (const [id, [state]] of expected) {
    if (state === 'BLOCK') blocks.push(id)
    if (state !== 'PASS') unresolved.push(id)
  }
  const status = blocks.length ? 'CONFLICT' : unresolved.length ? 'NEEDS_REVIEW' : 'REVIEWABLE'
  check(report.status === status && result.status === status, 'status mismatch')
  same(result.blocks, blocks.sort(), 'block mismatch')
  same(result.unresolved, unresolved.sort(), 'unresolved mismatch')
  check(result.synthetic === true && result.authorized === false && result.source === 'local', 'invalid scope')
  const { digest, ...body } = result
  check(digest === fingerprint(body) && result.afterDigest === report.digest && result.beforeDigest === beforeDigest,
    'digest mismatch')
  const before = new Set(refs(example)), after = new Set(refs(input))
  const union = sorted(new Set([...before, ...after]))
  same(sorted(result.ranked.map(r => r.ref)), union, 'missing or duplicate candidate')
  const byRef = new Map(result.ranked.map(row => [row.ref, row]))
  for (const ref of union) {
    if (!before.has(ref)) check(byRef.get(ref).kind === 'added', 'addition lost')
    if (!after.has(ref)) check(byRef.get(ref).kind === 'removed', 'removal lost')
  }
  for (const f of report.findings) {
    check(f.refs.every(r => byRef.get(r)?.checks.includes(f.id)), 'citation lost')
    if (f.status === 'BLOCK') check(f.refs.some(r => byRef.get(r)?.direct.includes(f.id)), 'direct blocker lost')
  }
  return { status, blocks, unresolved, digest: report.digest, candidates: union.length }
}

const round = n => Math.round(n * 1000) / 1000
function timing(ms) {
  ms.sort((a, b) => a - b)
  const at = p => round(ms[Math.ceil(ms.length * p) - 1])
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) }
}

export function runStress(count = 1200, rank = rankPair) {
  if (!Number.isSafeInteger(count) || count < 1 || count > maximum) throw new RangeError('Invalid stress count')
  const start = performance.now()
  const statuses = { REVIEWABLE: 0, NEEDS_REVIEW: 0, CONFLICT: 0 }
  const issues = Object.fromEntries(Object.values(domains).map(d => [d, 0]))
  const features = {}
  const seen = new Set(), rankMs = [], caseMs = []
  const hash = createHash('sha256')
  const before = reviewDossier(example)
  let multiDomain = 0, multiBlock = 0, candidates = 0, blockers = 0
  for (const code of order.slice(0, count)) {
    const tick = performance.now()
    const { after, expected, tags } = scenario(code)
    const original = fingerprint(after)
    const at = performance.now()
    const result = rank(example, after)
    rankMs.push(performance.now() - at)
    const checked = validate(result, after, expected, before.digest)
    check(!seen.has(checked.digest), 'repeated normalized case')
    seen.add(checked.digest)
    same(rank(example, after), result, 'repeat mismatch')
    const reversed = structuredClone(after)
    for (const rows of Object.values(reversed.tables)) rows.reverse()
    same(rank(example, reversed), result, 'row order mismatch')
    check(fingerprint(after) === original, 'input mutated')
    statuses[checked.status]++
    const affected = new Set(checked.unresolved.map(domain))
    for (const name of affected) issues[name]++
    for (const name of tags) features[name] = (features[name] ?? 0) + 1
    if (affected.size > 1) multiDomain++
    if (checked.blocks.length > 1) multiBlock++
    candidates += checked.candidates
    blockers += checked.blocks.length
    hash.update(checked.digest).update(result.digest)
    caseMs.push(performance.now() - tick)
  }
  check(reviewDossier(example).digest === before.digest, 'baseline mutated')
  if (count >= prefix.length) {
    check(Object.values(statuses).every(Boolean) && Object.values(issues).every(Boolean) &&
      multiBlock > 0 && multiDomain > 0, 'coverage failure')
  }
  const elapsed = performance.now() - start
  return { contract: 'tsi.stress/1', synthetic: true, authorized: false, passed: true,
    cases: count, unique: seen.size, rankCalls: count * 3, statuses, issues, features, multiDomain, multiBlock,
    candidates, blockers, replayDigest: hash.digest('hex'), elapsedMs: round(elapsed),
    casesPerSecond: round(count * 1000 / elapsed), firstRankMs: timing(rankMs), caseMs: timing(caseMs),
    maxRSSKiB: process.resourceUsage().maxRSS, humanEvaluation: null, simulatedReview: null }
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2)
    if (args.length > 1 || (args.length && !/^[1-9]\d{0,4}$/.test(args[0]))) throw new RangeError()
    console.log(JSON.stringify(runStress(args.length ? Number(args[0]) : undefined)))
  } catch (error) {
    console.log(JSON.stringify({ contract: 'tsi.stress/1', passed: false, authorized: false, synthetic: true,
      error: error instanceof RangeError ? 'invalid_count' : 'stress_failed', humanEvaluation: null, simulatedReview: null }))
    process.exitCode = 1
  }
}
