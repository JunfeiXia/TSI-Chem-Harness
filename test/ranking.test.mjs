// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { caseReview, challengeIds } from '../src/batch.mjs'
import { trialIds, trialReview } from '../src/trial.mjs'
import { assistChange, runHostedAssist } from '../src/core/assistant.mjs'
import { knowledgeCatalog, knowledgeFor, searchKnowledge } from '../src/core/knowledge.mjs'
import { rankEvidence, rankPair } from '../src/core/ranking.mjs'
import { fingerprint } from '../src/core/transfer.mjs'

const unique = values => [...new Set(values)]
const leads = brief => unique([...brief.gaps, ...brief.actions].map(item => item.refs[0]))
const raw = report => ({ contract: 'tsi.intake/1', tables: structuredClone(report.tables) })
const index = report => new Map(Object.entries(report.tables).flatMap(([table, rows]) =>
  rows.map(row => [row.ref, table])))

function checkCitations(result, { before, after, change }) {
  const previous = index(before)
  const current = index(after)
  const expected = unique([...previous.keys(), ...current.keys()]).sort()
  assert.deepEqual(result.ranked.map(item => item.ref).sort(), expected)
  const kinds = new Map(change.changes.map(c => [c.ref, c.kind]))
  const findings = new Map(after.findings.map(f => [f.id, f]))
  for (const [i, item] of result.ranked.entries()) {
    const { ref, table, score, reasons, checks, cards, direct } = item
    assert.equal(table, current.get(ref) ?? previous.get(ref))
    assert.equal(item.kind, kinds.get(ref) ?? 'same')
    assert.ok(Number.isSafeInteger(score))
    if (i) {
      const prior = result.ranked[i - 1]
      assert.ok(prior.score > score || (prior.score === score && prior.ref < ref))
    }
    assert.ok(reasons.length && reasons.every(s => typeof s === 'string' && /\p{Script=Han}/u.test(s)))
    const report = current.has(ref) ? after : before
    const linked = report.findings.filter(f => f.refs.includes(ref))
    assert.deepEqual(checks.toSorted(), linked.map(f => f.id).sort())
    assert.ok(direct.every(id => checks.includes(id)))
    const citations = linked.flatMap(f => knowledgeFor(findings.get(f.id) ?? f).map(c => c.id))
    assert.deepEqual(cards.toSorted(), unique(citations).sort())
  }
  // A single original may cover multiple blocks. All of them must have a
  // direct, current original within a prefix no longer than the block count.
  const prefix = result.ranked.slice(0, result.blocks.length)
  for (const id of result.blocks) assert.ok(prefix.some(r => current.has(r.ref) && r.direct.includes(id)))
}

test('all 126 public rankings preserve P4.8 lead order, original records, checks, blockers and citations', () => {
  const library = knowledgeCatalog()
  const baselines = []
  const penalties = new Set()
  const different = []
  const ids = [...challengeIds(), ...trialIds()]
  assert.equal(ids.length, 126)
  for (const id of ids) {
    const review = id[0] === 'K' ? caseReview(id) : trialReview(id)
    const { before, after } = review
    const { digest, ...result } = rankEvidence(id)
    assert.equal(result.contract, 'tsi.ranking/1')
    assert.equal(result.version, '1.3.0')
    assert.equal(result.priorVersion, '1.2.0')
    const entries = new Map(result.ranked.map(row => [row.ref,row]))
    for (const row of result.ranked) {
      assert.ok(['process','equipment','material','quality','compliance'].includes(row.domain))
      penalties.add(row.diversityPenalty)
      assert.ok(Number.isSafeInteger(row.focusScore) && row.focusScore >= 0)
      if (row.kind === 'removed') assert.deepEqual(row.anchors, [])
      for (const peer of row.anchors) assert.ok(entries.get(peer).anchors.includes(row.ref))
      if (row.kind !== 'removed' && row.direct.some(check => result.unresolved.includes(check))) {
        assert.equal(row.diversityPenalty, 0)
      }
      if (row.diversityPenalty) assert.ok(row.reasons.some(reason =>
        reason.includes(row.diversityPenalty === 58 ? '未决检查' : '同领域')))
    }
    assert.deepEqual(result.prior.toSorted(), result.ranked.map(r => r.ref).sort())
    assert.ok(result.ranked.every(r => Number.isSafeInteger(r.linkScore)))
    assert.equal(result.caseId, id)
    assert.equal(result.source, 'local')
    assert.equal(result.synthetic, true)
    assert.equal(result.authorized, false)
    assert.equal(result.assistDigest, null)
    assert.equal(result.beforeDigest, before.digest)
    assert.equal(result.afterDigest, after.digest)
    assert.equal(result.knowledgeDigest, library.digest)
    assert.equal(digest, fingerprint(result))
    assert.equal(result.status, after.status)
    const checks = predicate => after.findings.filter(predicate).map(f => f.id).sort()
    assert.deepEqual(result.blocks, checks(f => f.status === 'BLOCK'))
    assert.deepEqual(result.unresolved, checks(f => f.status !== 'PASS'))
    assert.deepEqual(result.baseline, leads(assistChange(id)), id)
    baselines.push([id, result.baseline])
    checkCitations(result, review)
    assert.doesNotMatch(JSON.stringify(result), /"(tables|reviewer|expected|opinion|binding|tasks|team|split|noteRef)":/)

    // Fresh pairs have no inherited opinions. This affects the earlier
    // assistant's action list in some K fixtures, never the ranked evidence.
    const pair = rankPair(raw(before), raw(after))
    assert.equal(pair.caseId, null)
    assert.deepEqual(pair.ranked, result.ranked)
    assert.deepEqual(pair.blocks, result.blocks)
    if (fingerprint(pair.baseline) !== fingerprint(result.baseline)) different.push(id)
  }
  assert.equal(different.length, 15)
  assert.deepEqual(penalties, new Set([0,18,58]))
  assert.ok(different.every(id => id.startsWith('K')))
  assert.equal(fingerprint(baselines), 'f038439592682829bb3c932e81f662b2c10f2243fd31e52c3f12566ed56fedb8')
})

test('deleted evidence stays historical, and invalid or ambiguous pairs cannot acquire a ranking', () => {
  const report = rankEvidence('K021')
  const deleted = report.ranked.find(r => r.ref === 'D3')
  assert.equal(deleted.kind, 'removed')
  assert.match(deleted.reasons.join(' '), /历史/)
  assert.ok(deleted.direct.includes('equipment.inspection.T3'))
  assert.ok(!report.baseline.includes('D3'))
  assert.ok(report.unresolved.includes('equipment.inspection.T3'))
  const { before, after } = caseReview('K021')
  const a = raw(before)
  const b = raw(after)
  b.tables.compliance[0].ref = 'D3'
  assert.throws(() => rankPair(a, b), /Ambiguous/)
  assert.throws(() => rankPair(a, a))
  assert.throws(() => rankPair(a, { ...raw(after), expected: 'CONFLICT' }))
  const other = raw(after)
  other.tables.scope[0].dossierId = 'E2'
  assert.throws(() => rankPair(a, other))
  for (const doc of [a, b]) Object.assign(doc.tables.scope[0], { kind: 'deidentified', authorizationRef: 'A2' })
  b.tables.compliance[0].ref = 'J1'
  assert.throws(() => rankPair(a, b), /synthetic/)
  for (const value of ['K000', 'T055', 'K073', 'T001 ', '../K055', 'H001', ['K055'], null]) {
    assert.throws(() => rankEvidence(value), RangeError)
  }
})

// A local scripted adapter only. Select the same permitted original for the
// K019 gap and both pending roles, or use the first legal slot in other cases.
const hosted = (id, choice = 1) => runHostedAssist(id, messages => {
  const template = JSON.parse(messages[0].content.split('\n').at(-1))
  if (id === 'K019') template.slots = { g1: choice, equipment: [1, choice], ehs: [1, choice] }
  return { role: 'assistant', content: JSON.stringify(template) }
})

test('only a verified direct lead earns credit once, with no changes to findings or authorizations', async () => {
  const local = rankEvidence('K019')
  const brief = await hosted('K019')
  assert.equal(brief.source, 'model')
  assert.deepEqual([...brief.gaps, ...brief.actions].map(r => r.refs[0]), ['C1', 'C1', 'C1'])
  const boosted = rankEvidence('K019', brief)
  assert.equal(boosted.assistDigest, brief.digest)
  assert.equal(boosted.source, 'model')
  const expected = structuredClone(local.ranked)
  expected[0].score += 7
  expected[0].reasons.splice(-1, 0, '模型首引已核验')
  assert.deepEqual(boosted.ranked, expected)
  for (const field of ['status', 'blocks', 'unresolved', 'baseline', 'authorized', 'synthetic']) {
    assert.deepEqual(boosted[field], local[field])
  }
  const indirect = await hosted('K019', 6)
  assert.equal(indirect.source, 'model')
  assert.equal(indirect.gaps[0].refs[0], 'X3')
  assert.deepEqual(rankEvidence('K019', indirect).ranked, local.ranked)
  const reordered = rankEvidence('K070', await hosted('K070'))
  assert.notDeepEqual(reordered.ranked.map(r => r.ref), rankEvidence('K070').ranked.map(r => r.ref))
  const fallback = rankEvidence('K019', await hosted('K019', 0))
  assert.equal(fallback.source, 'fallback')
  assert.equal(fallback.failure, 'uncited')
  assert.deepEqual(fallback.ranked, local.ranked)
  assert.deepEqual(rankEvidence('K019', assistChange('K019')).ranked, local.ranked)
})

test('cross-case, relabelled and rehashed forged suggestions fail closed', async () => {
  const brief = await hosted('K019')
  assert.throws(() => rankEvidence('T019', brief), /mismatch/)
  for (const edit of [
    r => { r.authorized = true },
    r => { r.caseId = 'T019' },
    r => { r.basisDigest = '0'.repeat(64) },
    r => { r.status = 'REVIEWABLE' },
    r => { r.gaps[0].refs[0] = 'J1' },
    r => { r.actions.pop() },
    r => { r.source = 'local' }
  ]) {
    const { digest, ...body } = structuredClone(brief)
    edit(body)
    assert.throws(() => rankEvidence(body.caseId, { ...body, digest: fingerprint(body) }), TypeError)
  }
  brief.gaps.length = 0
  assert.equal(rankEvidence('K019').ranked[0].ref, 'C1')
})

function cli(name, ...args) {
  const script = fileURLToPath(new URL('../src/' + name + '-cli.mjs', import.meta.url))
  return spawnSync(process.execPath, [script, ...args], {
    env: { ...process.env, DEEPSEEK_API_KEY: '' }, encoding: 'utf8', windowsHide: true
  })
}

test('rank CLI accepts only one matching receipt, checks the entire list and reports fallback separately', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'tsi-rank-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'receipt.json')
  const save = result => writeFileSync(file, JSON.stringify(result))
  const replay = () => cli('rank', 'K019', '--replay', file)
  const local = cli('rank', 'T001')
  assert.equal(local.status, 0)
  assert.deepEqual(JSON.parse(local.stdout), rankEvidence('T001'))
  const valid = await hosted('K019')
  const other = assistChange('T002')
  save([other, valid])
  const accepted = replay()
  assert.equal(accepted.status, 0)
  assert.deepEqual(JSON.parse(accepted.stdout), rankEvidence('K019', valid))
  save(await hosted('K019', 0))
  const fallback = replay()
  assert.equal(fallback.status, 1)
  assert.equal(JSON.parse(fallback.stdout).failure, 'uncited')
  function rejected(result) {
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
    assert.doesNotMatch(result.stderr, /receipt\.json|tsi-rank-|sensitive-value/)
  }
  for (const value of [[], other, [valid, valid], [valid, { ...other, summary: 'sensitive-value' }]]) {
    save(value)
    rejected(replay())
  }
  writeFileSync(file, JSON.stringify(valid).replace('{"contract"', '{"contract":"sensitive-value","contract"'))
  rejected(replay())
  for (const args of [[], ['H001'], ['K019', '--replay'], ['K019', '--unknown'], ['K019', '--live', file]]) {
    rejected(cli('rank', ...args))
  }
})

test('knowledge CLI returns the frozen catalogue metadata and literal searches within a selected domain', () => {
  const { cards, ...metadata } = knowledgeCatalog()
  const result = cli('knowledge', 'equipment.fit.T1', 'equipment')
  assert.equal(result.status, 0)
  const matches = searchKnowledge({ query: 'equipment.fit.T1', domain: 'equipment', limit: 50 })
  assert.ok(matches.length > 0 && matches.every(card => card.domain === 'equipment'))
  assert.deepEqual(JSON.parse(result.stdout), { ...metadata, total: cards.length, matches })
  assert.deepEqual(JSON.parse(cli('knowledge', '.*').stdout).matches, [])
  for (const args of [['sensitive-value', 'unknown'], ['x'.repeat(121)], ['x', 'material', 'extra']]) {
    const bad = cli('knowledge', ...args)
    assert.equal(bad.status, 2)
    assert.equal(bad.stdout, '')
    assert.doesNotMatch(bad.stderr, /sensitive-value|Error:|node:/)
  }
})
