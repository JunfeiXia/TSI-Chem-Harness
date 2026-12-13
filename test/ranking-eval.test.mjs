// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rankingGates, runRanking } from '../tools/evaluation/ranking.mjs'
import { priorRanking } from '../src/core/ranking.mjs'
import { lotScopes } from '../src/core/multilot.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { challengeCases } from '../src/providers/challenge.mjs'
import { trialCases } from '../src/providers/trial.mjs'
import example from '../src/providers/dossier-example.json' with { type: 'json' }

// Public regression examples only. Both proposals differ from the K/T pairs.
function examples() {
  const pair = id => ({ id, before: structuredClone(example), after: structuredClone(example) })
  const a = pair('H801')
  const b = pair('H802')
  a.after.tables.inspections.splice(1, 1)
  b.after.tables.compliance[0].state = 'rejected'
  b.after.tables.inspections[2].state = 'pending'
  return [a, b]
}

function labels() {
  return [
    { id: 'H802', domain: 'compliance', status: 'CONFLICT', blocks: ['compliance.scope'], refs: ['J1', 'D3', 'T3'] },
    { id: 'H801', domain: 'equipment', status: 'NEEDS_REVIEW', blocks: [], refs: ['D2'] }
  ]
}

// Keep reference keys fixed. Count current hits directly in the predicted
// prefix, so a legitimate ordering change does not change the scoring test.
function prefixHits(order, refs, k) {
  return order.slice(0, k).filter(ref => refs.includes(ref)).length
}

function refresh(input) {
  const scopes = lotScopes(input.tables)
  for (const row of input.tables.equipment) row.scopeKey = scopes.steps[row.step]
  for (const row of input.tables.compliance) row.scopeKey = scopes.line
}

test('the prior comparison reproduces all public P4.11 local orders before the algorithm change', () => {
  const orders = [...challengeCases(), ...trialCases()].map(({ id, before, after }) =>
    [id, priorRanking(before, after)])
  assert.equal(orders.length, 126)
  assert.equal(fingerprint(orders), 'cc98f4541981c18143b5502c3c6c75617860ed013982fa40406e7f3e7fe7ba3b')
})

const script = fileURLToPath(new URL('../tools/evaluation/ranking.mjs', import.meta.url))
function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'tsi-ranking-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const path = file => join(cwd, file)
  const write = (file, value) => writeFileSync(path(file), typeof value === 'string' ? value : JSON.stringify(value))
  const raw = file => readFileSync(path(file), 'utf8')
  const read = file => JSON.parse(raw(file))
  const hash = file => createHash('sha256').update(raw(file)).digest('hex')
  const run = (mode, ...files) => runRanking([mode, ...files.map(path)])
  const cli = (...args) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', windowsHide: true })
  return { cwd, write, raw, read, hash, run, cli }
}

test('prediction precedes any labels, score replays by ID, and summary contains aggregate evidence only', t => {
  const { cwd, cli, run, raw, read, write, hash } = workspace(t)
  write('input', examples())
  const first = cli('predict', 'input', 'pred')
  assert.equal(first.status, 0, first.stderr)
  assert.equal(first.stderr + first.stdout, '')
  assert.deepEqual(readdirSync(cwd).sort(), ['input', 'pred'])
  const frozen = read('pred')
  assert.equal(frozen.version, '1.3.0')
  assert.equal(frozen.priorVersion, '1.2.0')
  assert.equal(frozen.domainRecallAt3TolerancePp, 3)
  assert.equal(frozen.priorOrdersDigest, fingerprint(frozen.rows.map(r => [r.id, r.prior])))
  for (const row of frozen.rows) assert.deepEqual(row.prior.toSorted(), row.ranked.toSorted())
  assert.equal(frozen.inputsDigest, hash('input'))
  assert.match(frozen.sourceDigest, /^[a-f0-9]{64}$/)
  assert.deepEqual(frozen.rows.map(r => r.baseline), [['T2', 'T1', 'X1'], ['J1', 'D3', 'T1', 'X1']])
  assert.equal(frozen.rows[0].prior[0], 'D2')
  assert.doesNotMatch(raw('pred'), /"tables"|"reviewer"|"domain"|"expected"/)
  assert.throws(() => run('predict', 'input', 'pred'))
  assert.deepEqual(read('pred'), frozen)

  const [b, a] = labels()
  const [left, right] = frozen.rows.map(row => row.ranked)
  const hits = k => prefixHits(left, a.refs, k) + prefixHits(right, b.refs, k)
  const rightHits = prefixHits(right, b.refs, 3)
  const overall = hits(1) === 2 && rightHits >= 2
  write('key', [b, a])
  const scored = cli('score', 'input', 'pred', 'key', 'summary')
  assert.equal(scored.status, overall ? 0 : 1, scored.stderr)
  assert.equal(scored.stderr + scored.stdout, '')
  const { digest, ...summary } = read('summary')
  assert.equal(digest, fingerprint(summary))
  assert.equal(summary.status, overall ? 'PASS' : 'FAIL')
  assert.equal(summary.inputsDigest, hash('input'))
  assert.equal(summary.predictionsDigest, hash('pred'))
  assert.equal(summary.labelsDigest, hash('key'))
  assert.equal(summary.knowledgeDigest, frozen.knowledgeDigest)
  assert.equal(summary.comparison, 'P4.12 vs P4.11')
  assert.equal(summary.evaluationMode, 'automated')
  assert.equal(summary.humanEvaluation, null)
  assert.equal(summary.simulatedReview, null)
  assert.deepEqual(summary.gates, { statusAndBlocks: 'PASS', pooledRecallAt3: hits(3) >= 3 ? 'PASS' : 'FAIL',
    overallHitAt1: hits(1) === 2 ? 'PASS' : 'FAIL', processHitAt1: 'NOT_TESTED',
    equipmentHitAt1: prefixHits(left,a.refs,1) ? 'PASS' : 'FAIL', materialHitAt1: 'NOT_TESTED',
    domainRecallAt3: { process: 'NOT_TESTED', equipment: prefixHits(left, a.refs, 3) ? 'PASS' : 'FAIL',
      material: 'NOT_TESTED', quality: 'NOT_TESTED', compliance: rightHits >= 2 ? 'PASS' : 'FAIL' } })
  assert.equal(summary.domainRegressions.length === 0, overall)
  assert.deepEqual(summary.safety, { replayed: 2, exactCandidateSets: 2, exactPriorCandidateSets: 2,
    unchangedStatusAndBlocks: 2, unauthorizedApprovals: 0 })
  assert.doesNotMatch(raw('summary'), /H80[12]|"D2"|compliance\.scope|NEEDS_REVIEW|CONFLICT|tsi-ranking-|"rows"/)
  const { total, domains } = summary
  assert.equal(total.relevant, 4)
  assert.equal(total.baseline.recallAt3, 2 / 4)
  assert.equal(total.baseline.hitAt1, 0.5)
  assert.equal(total.baseline.mrr, 0.5)
  assert.equal(total.ranked.hitAt1, hits(1) / 2)
  assert.equal(total.ranked.recallAt3, hits(3) / 4)
  assert.equal(total.ranked.precisionAt3, hits(3) / 6)
  assert.equal(total.ranked.recallAt5, hits(5) / 4)
  const gain = 1 + 1 / Math.log2(3)
  assert.equal(total.prior.ndcgAt3, (1 + gain / (gain + 0.5)) / 2)
  assert.equal(total.prior.mrr, 1)
  assert.equal(total.prior.recallAt3, 3 / 4)
  assert.equal(total.deltaRecallAt3, (hits(3) - 3) / 4)
  assert.equal(total.deltaFromBaselineAt3, (hits(3) - 2) / 4)
  assert.equal(total.improved + total.tied + total.declined, 2)
  assert.equal(domains.compliance.ranked.recallAt3, rightHits / 3)
  assert.equal(domains.equipment.baseline.recallAt5, 0)
  assert.equal(domains.material.cases, 0)
  assert.equal(domains.process.ranked.ndcgAt3, null)
  assert.equal(domains.process.deltaHitsAt1, null)
  assert.equal(domains.process.deltaHitAt1, null)
  assert.equal(domains.process.deltaRecallAt3Pp, null)
  assert.equal(domains.process.prior.hitAt1, null)
  assert.equal(domains.quality.ranked.recallAt3, null)
  assert.throws(() => run('score', 'input', 'pred', 'key', 'summary'))
  assert.equal(run('score', 'input', 'pred', 'key', 'again'), scored.status)
  assert.equal(raw('summary'), raw('again'))
})

test('status and block mismatches fail with a reproducible private audit', t => {
  const { write, run, read, cli } = workspace(t)
  write('input', examples())
  run('predict', 'input', 'pred')
  const [b, a] = labels()
  write('key', [{ ...a, status: 'CONFLICT', blocks: ['equipment.fit.T1'] },
    { ...b, status: 'NEEDS_REVIEW', blocks: [] }])
  assert.equal(cli('score', 'input', 'pred', 'key', 'summary').status, 1)
  const { total, status, digest } = read('summary')
  assert.equal(status, 'FAIL')
  assert.equal(total.statusMismatches, 2)
  assert.equal(total.blockMismatches, 2)
  assert.equal(total.missedConflicts, 1)
  assert.equal(total.missedBlocks, 1)
  assert.equal(total.extraBlocks, 1)
  assert.equal(run('audit', 'input', 'pred', 'key', 'private'), 1)
  const audit = read('private')
  assert.equal(audit.summaryDigest, digest)
  assert.equal(audit.gates.statusAndBlocks, 'FAIL')
  assert.equal(audit.humanEvaluation, null)
  assert.equal(audit.simulatedReview, null)
  assert.deepEqual(audit.rows[0].missedBlocks, ['equipment.fit.T1'])
  assert.deepEqual(audit.rows[1].extraBlocks, ['compliance.scope'])
  assert.deepEqual(audit.rows[0].baseline.positions, [null])
  assert.deepEqual(audit.rows[0].prior.positions, [1])
  const [first, second] = read('pred').rows
  assert.deepEqual(audit.rows[0].ranked.positions, [first.ranked.indexOf('D2') + 1])
  assert.throws(() => run('audit', 'input', 'pred', 'key', 'private'))

  write('blocks', [a, { ...b, blocks: ['equipment.inspection.T3'] }])
  assert.equal(run('score', 'input', 'pred', 'blocks', 'different'), 1)
  assert.equal(read('different').total.statusMismatches, 0)
  write('regress', [{ ...a, refs: ['T1'] }, b])
  // Loss relative to P4.8 alone must not fail the primary comparison.
  const compared = prefixHits(second.ranked, b.refs, 3) >= 2 &&
    (first.ranked[0] === 'T1' || b.refs.includes(second.ranked[0]))
  assert.equal(run('score', 'input', 'pred', 'regress', 'lower'), compared ? 0 : 1)
  const lower = read('lower').total
  assert.equal(lower.statusMismatches + lower.blockMismatches, 0)
  assert.equal(lower.deltaRecallAt3, (lower.ranked.hitsAt3 - 2) / 4)
  assert.equal(lower.deltaFromBaselineAt3, (lower.ranked.hitsAt3 - 3) / 4)
  assert.equal(lower.prior.mrr, (1 / 16 + 1) / 2)
})

test('domain recall tolerates exactly three points and exposes every drop even if totals improve', () => {
  // Counter fixtures only. Hold totals constant by putting matching gains
  // in the other domain, so only one gate can fail at a time.
  function combined(relevant, losses, gains = losses) {
    const group = (count, oldHits, newHits) => ({
      cases: Math.ceil(count / 3), relevant: count,
      prior: { hitsAt3: oldHits, hitsAt1: 5 }, ranked: { hitsAt3: newHits, hitsAt1: 5 }
    })
    const groups = { process: { cases: 0 }, equipment: group(relevant, 22, 22 - losses),
      material: group(40, 20, 20 + gains), quality: { cases: 0 }, compliance: { cases: 0 } }
    const total = { statusMismatches: 0, blockMismatches: 0,
      prior: { hitsAt3: 42, hitsAt1: 10 }, ranked: { hitsAt3: 42 - losses + gains, hitsAt1: 10 } }
    return rankingGates(total, groups)
  }
  const boundary = combined(100, 3, 4)
  assert.equal(boundary.status, 'PASS')
  assert.equal(boundary.gates.domainRecallAt3.equipment, 'PASS')
  assert.deepEqual(boundary.domainRegressions, [{ domain: 'equipment', cases: 34, relevant: 100,
    deltaHitsAt3: -3, deltaRecallAt3Pp: -3, deltaHitsAt1: 0, deltaHitAt1Pp: 0, recallAt3Gate: 'PASS' }])
  const below = combined(99, 3)
  assert.equal(below.status, 'FAIL')
  assert.equal(below.gates.pooledRecallAt3, 'PASS')
  assert.equal(below.gates.domainRecallAt3.equipment, 'FAIL')
  assert.equal(below.domainRegressions[0].deltaRecallAt3Pp, -300 / 99)
  assert.equal(combined(33, 1).status, 'FAIL')
  assert.equal(combined(34, 1).status, 'PASS')
  const pooledLoss = combined(100, 1, 0)
  assert.equal(pooledLoss.status, 'FAIL')
  assert.equal(pooledLoss.gates.domainRecallAt3.equipment, 'PASS')
  assert.equal(pooledLoss.gates.pooledRecallAt3, 'FAIL')
})

test('overall and process first-hit losses independently block an otherwise level comparison', () => {
  const counts = hitsAt1 => ({ cases: 10, relevant: 20,
    prior: { hitsAt3: 17, hitsAt1: 8 }, ranked: { hitsAt3: 17, hitsAt1 } })
  function decide(process, other) {
    const groups = { process: counts(process), equipment: counts(other), material: { cases: 0 },
      quality: { cases: 0 }, compliance: { cases: 0 } }
    return rankingGates({ statusMismatches: 0, blockMismatches: 0,
      prior: { hitsAt3: 34, hitsAt1: 16 }, ranked: { hitsAt3: 34, hitsAt1: process + other } }, groups)
  }
  const overall = decide(8, 7)
  assert.equal(overall.status, 'FAIL')
  assert.equal(overall.gates.overallHitAt1, 'FAIL')
  assert.equal(overall.gates.processHitAt1, 'PASS')
  const processLoss = decide(7, 9)
  assert.equal(processLoss.status, 'FAIL')
  assert.equal(processLoss.gates.overallHitAt1, 'PASS')
  assert.equal(processLoss.gates.processHitAt1, 'FAIL')
  const material = rankingGates({statusMismatches:0,blockMismatches:0,...counts(8)},
    {material:counts(7),equipment:counts(9),quality:{cases:0},process:{cases:0},compliance:{cases:0}})
  assert.equal(material.gates.materialHitAt1,'FAIL')
  assert.equal(material.status,'FAIL')
  const allowed = decide(9, 7)
  assert.equal(allowed.status, 'FAIL')
  assert.equal(allowed.gates.equipmentHitAt1, 'FAIL')
  assert.equal(allowed.domainRegressions[0].domain, 'equipment')
  assert.equal(allowed.domainRegressions[0].deltaHitAt1Pp, -10)
})

test('paired process and equipment scoring preserves the frozen P4.11 orders in private audit', t => {
  const { write, run, read } = workspace(t)
  const pair = id => ({ id, before: example, after: structuredClone(example) })
  const a = pair('H811')
  const b = pair('H812')
  a.after.tables.scope[0].end = '2026-11-04'
  Object.assign(a.after.tables.steps[2], { amount: '166', residue: '4' })
  Object.assign(b.after.tables.steps[0], { amount: '66', residue: '4' })
  refresh(a.after)
  refresh(b.after)
  write('inputs', [a, b])
  run('predict', 'inputs', 'predictions')
  const [first, second] = read('predictions').rows
  assert.equal(first.prior[0], 'T3')
  assert.ok(second.prior.indexOf('C3') >= 3)
  const references = [
    { id: a.id, domain: 'process', status: 'REVIEWABLE', blocks: [], refs: ['T3', 'F1'] },
    { id: b.id, domain: 'equipment', status: 'NEEDS_REVIEW', blocks: [], refs: ['T1', 'N5'] }
  ]
  write('labels', references)
  const delta = (row, refs, k) => prefixHits(row.ranked, refs, k) - prefixHits(row.prior, refs, k)
  const processFirst = delta(first, references[0].refs, 1)
  const processTop3 = delta(first, references[0].refs, 3)
  const equipmentTop3 = delta(second, references[1].refs, 3)
  const hitChange = processFirst + delta(second, references[1].refs, 1)
  const exitCode = Math.min(processFirst, processTop3, equipmentTop3, hitChange) < 0 ? 1 : 0
  assert.equal(run('score', 'inputs', 'predictions', 'labels', 'summary'), exitCode)
  const summary = read('summary')
  assert.equal(summary.gates.processHitAt1, processFirst < 0 ? 'FAIL' : 'PASS')
  assert.equal(summary.gates.domainRecallAt3.process, processTop3 < 0 ? 'FAIL' : 'PASS')
  assert.equal(summary.domains.process.deltaHitAt1, processFirst)
  assert.equal(run('audit', 'inputs', 'predictions', 'labels', 'details'), exitCode)
  const details = read('details')
  assert.equal(details.summaryDigest, summary.digest)
  assert.deepEqual(details.gates, summary.gates)
  assert.equal(details.rows[0].deltaHitsAt1, processFirst)
  assert.equal(details.rows[1].deltaHitsAt3, equipmentTop3)
})

test('reject duplicate IDs, copied public inputs, changed precision, extraneous keys and real records', t => {
  const { write, run, cwd, cli } = workspace(t)
  const [a, b] = examples()
  const alias = structuredClone(a)
  alias.id = b.id
  alias.after.tables.sources.reverse()
  alias.before.tables.steps[0].amount = '065.0'
  const confidential = structuredClone(a)
  for (const doc of [confidential.before, confidential.after]) {
    Object.assign(doc.tables.scope[0], { kind: 'deidentified', authorizationRef: 'AP3' })
  }
  for (const data of [[], Array(201).fill(a), [null], [a, { ...b, id: a.id }], [a, alias],
    [a, { ...alias, before: alias.after, after: alias.before }], [{ ...a, id: 'K001' }],
    [{ ...a, before: a.after }], [{ ...a, expected: 'hidden-value' }], [confidential],
    JSON.stringify([a]).replace('"100"', '100.0000000000000001'),
    JSON.stringify([a]).replace('"id":', '"\\u0069d":"H012","id":')]) {
    write('input', data)
    assert.throws(() => run('predict', 'input', 'pred'))
  }
  for (const { before, after } of [challengeCases()[0], trialCases().at(-1)]) {
    before.tables.steps.reverse()
    write('input', [{ id: a.id, before, after }])
    assert.throws(() => run('predict', 'input', 'pred'))
  }
  for (const source of [a, challengeCases()[18]]) {
    const { before, after } = structuredClone(source)
    const renamed = { id: 'H840', before, after }
    const data = source === a ? [a, renamed] : [renamed]
    for (const doc of [before, after]) doc.tables.scope[0].dossierId = 'EX921'
    write('input', data)
    assert.throws(() => run('predict', 'input', 'pred'))
    refresh(before)
    refresh(after)
    write('input', data)
    assert.throws(() => run('predict', 'input', 'pred'))
  }
  write('secret-path', [{ ...a, extra: 'hidden-value' }])
  for (const args of [['predict', 'secret-path', 'pred'], ['predict', 'secret-path', 'key', 'pred']]) {
    const bad = cli(...args)
    assert.equal(bad.status, 2)
    assert.doesNotMatch(bad.stderr + bad.stdout, /secret-path|hidden-value|H801|tsi-ranking-/)
  }
  assert.deepEqual(readdirSync(cwd).sort(), ['input', 'secret-path'])
})

test('changed raw bytes or forged freeze cannot be scored, even with a recomputed digest', t => {
  const { write, run, read, raw, cwd } = workspace(t)
  write('input', examples())
  write('key', labels())
  run('predict', 'input', 'pred')
  write('changed', raw('input') + '\n')
  assert.throws(() => run('score', 'changed', 'pred', 'key', 'summary'))
  for (const key of ['version', 'knowledgeVersion', 'knowledgeDigest', 'sourceDigest', 'priorVersion', 'domainRecallAt3TolerancePp',
    'priorOrdersDigest', 'prior', 'ranked']) {
    const { digest, ...body } = read('pred')
    if (key === 'ranked' || key === 'prior') {
      body.rows[0][key].reverse()
      body.priorOrdersDigest = fingerprint(body.rows.map(r => [r.id, r.prior]))
    } else body[key] += '0'
    write('forged', JSON.stringify({ ...body, digest: fingerprint(body) }) + '\n')
    assert.throws(() => run('score', 'input', 'forged', 'key', 'summary'))
  }
  assert.ok(!readdirSync(cwd).includes('summary'))
})

test('reference lists are closed, complete and scoped to each dossier', t => {
  const { write, run, cwd } = workspace(t)
  write('input', examples())
  run('predict', 'input', 'pred')
  const [b, a] = labels()
  for (const data of [[a], [b, b], [a, { ...b, id: 'H007' }], [b, { ...a, status: 'CONFLICT' }],
    [a, { ...b, blocks: ['unknown'] }], [a, { ...b, blocks: [...b.blocks, ...b.blocks] }],
    [a, { ...b, status: 'REVIEWABLE' }], [a, { ...b, domain: 'other' }], [a, { ...b, path: 'private' }],
    ...[[], ['Q99'], ['D2', 'D2'], ['D2', 'J1', 'D1', 'D3']].map(refs => [b, { ...a, refs }])]) {
    write('key', data)
    assert.throws(() => run('score', 'input', 'pred', 'key', 'summary'))
  }
  assert.ok(!readdirSync(cwd).includes('summary'))
})

test('one and two hundred pairs are accepted, and a false clear always fails', t => {
  const { write, run, read } = workspace(t)
  const inputs = Array.from({ length: 200 }, (_, i) => {
    const after = structuredClone(example)
    after.tables.inspections[1].reviewer = 'U' + (100 + i)
    return { id: 'H' + (100 + i), before: example, after }
  })
  write('batch', inputs)
  assert.equal(run('predict', 'batch', 'frozen'), 0)
  assert.equal(read('frozen').rows.length, 200)
  write('single', inputs.slice(0, 1))
  write('key', [{ id: inputs[0].id, domain: 'equipment', status: 'NEEDS_REVIEW', blocks: [], refs: ['D2'] }])
  assert.equal(run('predict', 'single', 'pred'), 0)
  assert.equal(run('score', 'single', 'pred', 'key', 'summary'), 1)
  const { total } = read('summary')
  assert.equal(total.falseClear, 1)
  assert.equal(total.deltaRecallAt3, total.ranked.hitsAt3 - total.prior.hitsAt3)
  assert.equal(total.blockMismatches, 0)
})
