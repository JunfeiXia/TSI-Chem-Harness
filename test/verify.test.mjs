// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { demoCohort, freezeCohort, scoreCohort } from '../tools/evaluation/verify.mjs'
import { verificationDemo, verificationIds } from '../src/index.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { apply } from '../src/dsh/index.mjs'

test('DSH exposes only sixteen public snapshots without underlying dossiers', async () => {
  const registry = new Map()
  apply({ tools: { register(t) { registry.set(t.name, t) } } })
  const tool = registry.get('tsi_chem_verify_dossier')
  assert.deepEqual(tool.parameters.properties.caseId.enum, verificationIds)
  const active = { signal: new AbortController().signal }
  for (const caseId of verificationIds) {
    const { digest, ...full } = verificationDemo(caseId)
    assert.equal(fingerprint(full), digest)
    const { facts, findings, domains, ...summary } = full
    const result = await tool.execute({ caseId }, active)
    assert.deepEqual(result, { ...summary, digest })
    assert.equal(result.authorized, false)
    assert.equal(result.synthetic, true)
    assert.deepEqual(JSON.parse(tool.output.render({}, result)[0].text), result)
    assert.equal(facts.steps.length, caseId < 'V09' ? 2 : 3)
    assert.ok(findings.length > 10 && domains.balance)
  }
  const args = { caseId: 'V02' }
  await assert.rejects(tool.execute(args, { signal: AbortSignal.abort() }), { name: 'AbortError' })
  let touched = false
  for (const input of [null, {}, 'V02', { caseId: 'V00' }, { caseId: ['V01'] },
    { ...args, path: 'coordinator.json' }, { ...args, [Symbol()]: {} }, Object.create(args),
    { get caseId() { touched = true; return 'V01' } }]) {
    await assert.rejects(tool.execute(input, active), /built-in caseId/)
  }
  assert.equal(touched, false)
})

test('independent label intake requires an anonymous source, authorization reference and a held-out group', () => {
  const cohort = demoCohort()
  const privateExample = { ...cohort, synthetic: false, authorizationRef: 'AP20' }
  const { coordinator, sheets } = freezeCohort(privateExample, 'demo')
  assert.equal(coordinator.synthetic, false)
  assert.ok(!JSON.stringify(sheets).includes('AP20'))
  assert.equal(coordinator.predictions.length, 16)
  const row = coordinator.key.cases[0]
  const submit = role => ({
    reviewer: role, digest: coordinator.key.digest,
    answers: [{ code: row.codes[role], status: 'REVIEWABLE', critical: false, refs: ['F1'] }]
  })
  const single = scoreCohort(coordinator, { A: submit('A'), B: submit('B') })
  assert.equal(single.evaluation.scores.development.referenceTotal, 0)
  assert.equal(single.evaluation.scores.development.scored, 1)
  assert.deepEqual(single.evaluation.rows[0].refs, ['F1'])
  for (const x of Object.values(scoreCohort(coordinator, {}).evaluation.scores)) {
    assert.equal(x.pending, 8)
    assert.equal(x.scored, 0)
    assert.equal(x.coverage, 0)
  }
  for (const update of [{ synthetic: false }, { authorizationRef: 'https://example.test' },
    { cutoff: '2026-12-31' }, { extra: 'notes' }, { cases: [] }]) {
    assert.throws(() => freezeCohort({ ...cohort, ...update }))
  }
  const invalid = structuredClone(cohort)
  invalid.cases[0].input.scope.comment = 'private'
  assert.throws(() => freezeCohort(invalid))
  const tampered = structuredClone(coordinator)
  tampered.predictions[0].status = 'CONFLICT'
  assert.throws(() => scoreCohort(tampered, {}), /freeze/)
})

test('offline CLI handles partial, disputed and adjudicated votes without overwrites or publishing coordinator data', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsi-verify-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const cli = fileURLToPath(new URL('../tools/evaluation/verify.mjs', import.meta.url))
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' })
  const read = path => readFileSync(join(cwd, path), 'utf8')
  const doc = path => JSON.parse(read(path))
  const write = (name, obj) => writeFileSync(join(cwd, name), JSON.stringify(obj))
  assert.equal(run('demo', 'first').status, 0)
  const key = 'first/coordinator.json'
  const packet = doc(key)
  const sim = 'first/simulation/'
  const [a, b, c] = ['A','B','C'].map(x => sim + 'answers-' + x + '.json')
  assert.equal(run('demo', 'first').status, 2)
  assert.deepEqual(doc(key), packet)
  assert.equal(run('prepare', 'first/example.json', 'second').status, 0)
  assert.notEqual(doc('second/coordinator.json').freeze, packet.freeze)
  assert.equal(run('score', 'second/coordinator.json', 'other', a, b).status, 2)
  assert.equal(existsSync(join(cwd, 'other')), false)
  const partial = doc(b)
  partial.answers.length = 1
  write('one.json', partial)
  assert.equal(run('score', key, 'partial', a, 'one.json').status, 0)
  assert.equal(doc('partial/results.json').rows.filter(r => r.state === 'pending').length, 15)
  assert.equal(run('score', key, 'stage', a, b).status, 0)
  const first = doc('stage/results.json')
  assert.equal(first.rows.filter(r => r.state === 'disputed').length, 2)
  const referee = read('stage/review-C.html')
  for (const row of packet.key.cases) {
    assert.ok(!referee.includes(row.codes.A) && !referee.includes(row.codes.B))
    assert.equal(referee.includes(row.codes.C), ['V05', 'V16'].includes(row.id))
  }
  assert.equal(run('score', key, 'done', a, b, c).status, 0)
  const final = doc('done/results.json')
  assert.equal(final.simulatedVotes, true)
  assert.equal(final.authorized, false)
  for (const s of Object.values(final.scores)) {
    assert.equal(s.scored, 8)
    assert.equal(s.exact, 8)
    assert.equal(s.adjudicated, 1)
    assert.equal(s.referenceHits, s.referenceTotal)
    assert.ok(s.referencePredicted > s.referenceHits)
  }
  assert.equal(existsSync(join(cwd, 'done/review-C.html')), false)
  assert.match(read('done/results.md'), /脚本模拟/)
  const malformed = doc('first/example.json')
  malformed.cases[0].family = 'private family'
  write('broken.json', malformed)
  const error = run('prepare', 'broken.json', 'bad')
  assert.equal(error.status, 2)
  assert.doesNotMatch(error.stderr + error.stdout, /private family|broken.json/)
  assert.ok(!existsSync(join(cwd, 'bad')))
})
