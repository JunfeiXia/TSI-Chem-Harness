// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runRanking } from '../tools/evaluation/ranking.mjs'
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

function refresh(input) {
  const scopes = lotScopes(input.tables)
  for (const row of input.tables.equipment) row.scopeKey = scopes.steps[row.step]
  for (const row of input.tables.compliance) row.scopeKey = scopes.line
}

test('the prior comparison reproduces all public P4.9 local orders before the algorithm change', () => {
  const orders = [...challengeCases(), ...trialCases()].map(({ id, before, after }) =>
    [id, priorRanking(before, after)])
  assert.equal(orders.length, 126)
  assert.equal(fingerprint(orders), '75fbd48792c69a7898b4b5a76fdbe38eaf13647b707864a5198dc6e954c187c4')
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
  assert.equal(frozen.version, '1.1.1')
  assert.equal(frozen.priorVersion, '1.0.0')
  assert.equal(frozen.priorOrdersDigest, fingerprint(frozen.rows.map(r => [r.id, r.prior])))
  for (const row of frozen.rows) assert.deepEqual(row.prior.toSorted(), row.ranked.toSorted())
  assert.equal(frozen.inputsDigest, hash('input'))
  assert.match(frozen.sourceDigest, /^[a-f0-9]{64}$/)
  assert.deepEqual(frozen.rows.map(r => r.baseline), [['T2', 'T1', 'X1'], ['J1', 'D3', 'T1', 'X1']])
  assert.equal(frozen.rows[0].ranked[0], 'D2')
  assert.doesNotMatch(raw('pred'), /"tables"|"reviewer"|"domain"|"expected"/)
  assert.throws(() => run('predict', 'input', 'pred'))
  assert.deepEqual(read('pred'), frozen)

  write('key', labels())
  const scored = cli('score', 'input', 'pred', 'key', 'summary')
  assert.equal(scored.status, 0, scored.stderr)
  assert.equal(scored.stderr + scored.stdout, '')
  const { digest, ...summary } = read('summary')
  assert.equal(digest, fingerprint(summary))
  assert.equal(summary.status, 'PASS')
  assert.equal(summary.inputsDigest, hash('input'))
  assert.equal(summary.predictionsDigest, hash('pred'))
  assert.equal(summary.labelsDigest, hash('key'))
  assert.equal(summary.knowledgeDigest, frozen.knowledgeDigest)
  assert.equal(summary.comparison, 'P4.10 vs P4.9')
  assert.equal(summary.evaluationMode, 'automated')
  assert.equal(summary.humanEvaluation, null)
  assert.equal(summary.simulatedReview, null)
  assert.deepEqual(summary.gates, { statusAndBlocks: 'PASS', pooledRecallAt3: 'PASS', processHitAt1: 'NOT_TESTED' })
  assert.deepEqual(summary.safety, { replayed: 2, exactCandidateSets: 2, exactPriorCandidateSets: 2,
    unchangedStatusAndBlocks: 2, unauthorizedApprovals: 0 })
  assert.doesNotMatch(raw('summary'), /H80[12]|"D2"|compliance\.scope|NEEDS_REVIEW|CONFLICT|tsi-ranking-|"rows"/)
  const { total, domains } = summary
  assert.equal(total.relevant, 4)
  assert.equal(total.baseline.recallAt3, 2 / 4)
  assert.equal(total.baseline.hitAt1, 0.5)
  assert.equal(total.baseline.mrr, 0.5)
  assert.equal(total.ranked.hitAt1, 1)
  assert.equal(total.ranked.mrr, 1)
  assert.equal(total.ranked.recallAt3, 3 / 4)
  assert.equal(total.ranked.precisionAt3, 3 / 6)
  assert.equal(total.ranked.recallAt5, 1)
  const gain = 1 + 1 / Math.log2(3)
  assert.equal(total.ranked.ndcgAt3, (1 + gain / (gain + 0.5)) / 2)
  assert.equal(total.prior.recallAt3, 3 / 4)
  assert.equal(total.deltaRecallAt3, 0)
  assert.equal(total.deltaFromBaselineAt3, 1 / 4)
  assert.deepEqual([total.improved, total.tied, total.declined], [0, 2, 0])
  assert.equal(domains.compliance.ranked.recallAt3, 2 / 3)
  assert.equal(domains.equipment.baseline.recallAt5, 0)
  assert.equal(domains.material.cases, 0)
  assert.equal(domains.process.ranked.ndcgAt3, null)
  assert.equal(domains.process.deltaHitsAt1, null)
  assert.equal(domains.process.prior.hitAt1, null)
  assert.equal(domains.quality.ranked.recallAt3, null)
  assert.throws(() => run('score', 'input', 'pred', 'key', 'summary'))
  assert.equal(run('score', 'input', 'pred', 'key', 'again'), 0)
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
  assert.deepEqual(audit.rows[0].ranked.positions, [1])
  assert.throws(() => run('audit', 'input', 'pred', 'key', 'private'))

  write('blocks', [a, { ...b, blocks: ['equipment.inspection.T3'] }])
  assert.equal(run('score', 'input', 'pred', 'blocks', 'different'), 1)
  assert.equal(read('different').total.statusMismatches, 0)
  write('regress', [{ ...a, refs: ['T1'] }, b])
  // Loss relative to P4.8 alone must no longer fail the primary comparison.
  assert.equal(run('score', 'input', 'pred', 'regress', 'lower'), 0)
  const lower = read('lower').total
  assert.equal(lower.statusMismatches + lower.blockMismatches, 0)
  assert.equal(lower.declined, 0)
  assert.equal(lower.deltaRecallAt3, 0)
  assert.equal(lower.deltaFromBaselineAt3, -1 / 4)
  assert.equal(lower.prior.mrr, (1 / 16 + 1) / 2)
})

test('process first-hit and pooled top-three gates are independent of each other', t => {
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
  assert.equal(first.prior[0], 'F1')
  assert.equal(first.ranked[0], 'T3')
  assert.equal(second.prior[2], 'C3')
  assert.ok(second.ranked.indexOf('C3') >= 3)

  // Artificial keys probe each gate using exactly the same frozen orders.
  const score = (file, firstRef, secondRef) => {
    write('labels', [
      { id: a.id, domain: 'process', status: 'REVIEWABLE', blocks: [], refs: [firstRef] },
      { id: b.id, domain: 'equipment', status: 'NEEDS_REVIEW', blocks: [], refs: [secondRef] }
    ])
    return run('score', 'inputs', 'predictions', 'labels', file)
  }
  assert.equal(score('first', 'F1', 'T1'), 1)
  const regression = read('first')
  assert.equal(regression.total.deltaRecallAt3, 0)
  assert.equal(regression.domains.process.deltaHitsAt1, -1)
  assert.deepEqual(regression.gates, { statusAndBlocks: 'PASS', pooledRecallAt3: 'PASS', processHitAt1: 'FAIL' })
  assert.equal(score('third', 'T3', 'C3'), 1)
  const loss = read('third')
  assert.equal(loss.total.deltaRecallAt3, -0.5)
  assert.equal(loss.total.declined, 1)
  assert.deepEqual(loss.gates, { statusAndBlocks: 'PASS', pooledRecallAt3: 'FAIL', processHitAt1: 'PASS' })
  assert.equal(run('audit', 'inputs', 'predictions', 'labels', 'details'), 1)
  const details = read('details')
  assert.equal(details.summaryDigest, loss.digest)
  assert.equal(details.rows[0].deltaHitsAt1, 1)
  assert.equal(details.rows[1].deltaHitsAt3, -1)
  assert.equal(score('better', 'T3', 'N5'), 0)
  assert.equal(read('better').total.improved, 1)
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
  for (const key of ['version', 'knowledgeVersion', 'knowledgeDigest', 'sourceDigest', 'priorVersion',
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

test('one and two hundred pairs are accepted, and a false clear fails even with tied recall', t => {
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
  assert.equal(total.deltaRecallAt3, 0)
  assert.equal(total.blockMismatches, 0)
})
