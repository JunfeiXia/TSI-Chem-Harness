// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { reviewDossier } from '../../src/intake.mjs'
import { parseJson } from '../../src/core/intake-file.mjs'
import { knowledgeCatalog } from '../../src/core/knowledge.mjs'
import { priorRanking, rankPair } from '../../src/core/ranking.mjs'
import { fingerprint } from '../../src/core/transfer.mjs'
import { challengeCases } from '../../src/providers/challenge.mjs'
import { trialCases } from '../../src/providers/trial.mjs'

const domains = ['process', 'equipment', 'material', 'quality', 'compliance']
const states = ['REVIEWABLE', 'CONFLICT', 'NEEDS_REVIEW']
const protocol = { version: '1.3.0', priorVersion: '1.2.0', comparison: 'P4.12 vs P4.11',
  domainRecallAt3TolerancePp: 3, evaluationMode: 'automated', humanEvaluation: null, simulatedReview: null }
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const seal = body => ({ ...body, digest: fingerprint(body) })
const encode = document => Buffer.from(JSON.stringify(document) + '\n')
const check = ok => { if (!ok) throw new Error('Invalid ranking evaluation') }
const shape = (value, keys) => check(value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k)))
const subset = (list, allowed) => check(Array.isArray(list) && list.length <= allowed.size &&
  new Set(list).size === list.length && list.every(item => allowed.has(item)))
const exact = (list, allowed) => {
  subset(list, allowed)
  check(list.length === allowed.size)
}

// Preserve original file bytes, including any BOM and whitespace, for replay.
function read(path) {
  check(lstatSync(path).isFile())
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    check(stat.isFile() && stat.size > 0 && stat.size <= 256 * 1024 * 1024)
    const bytes = Buffer.alloc(stat.size + 1)
    check(readSync(fd, bytes) === stat.size)
    return bytes.subarray(0, stat.size)
  } finally { closeSync(fd) }
}

// Pin implementation bytes even when a version number has not been bumped.
function sourceDigest() {
  const files = ['tools/evaluation/ranking.mjs', 'src/intake.mjs', 'src/providers/intake.json',
    'src/providers/knowledge.mjs', ...['intake-file', 'ranking', 'ranking-focus', 'assistant', 'knowledge', 'review-scope',
      'revisions', 'transfer', 'review', 'multilot', 'handoff', 'verification', 'change-control']
      .map(name => 'src/core/' + name + '.mjs')]
  const source = file => new URL('../../' + file, import.meta.url)
  for (const policy of ['src/core/knowledge-policy.mjs', 'src/core/ranking-policy.mjs']) {
    if (existsSync(source(policy))) files.push(policy)
  }
  return fingerprint(files.map(file => [file, hash(readFileSync(source(file)))]))
}

// Ignore exercise and dossier IDs for overlap detection. Catch a renamed
// dossier both with unchanged keys and with recalculated scope keys. Preserve
// the distinction between current, opposite-version, unknown and absent keys.
function pairKeys(a, b) {
  function project(doc, other, remap) {
    const { scope, equipment, compliance, ...tables } = doc.tables
    function key(row) {
      if (!remap || row.scopeKey === null) return row
      const expected = report => row.step ? report.scopes.steps[row.step] : report.scopes.line
      const scopeKey = row.scopeKey === expected(doc) ? 'current'
        : row.scopeKey === expected(other) ? 'opposite' : row.scopeKey
      return { ...row, scopeKey }
    }
    return fingerprint({ ...tables, scope: [{ ...scope[0], dossierId: null }],
      equipment: equipment.map(key), compliance: compliance.map(key) })
  }
  return [false, true].map(remap =>
    fingerprint([remap, [project(a, b, remap), project(b, a, remap)].sort()]))
}
let publicKeys
function exclusions() {
  publicKeys ??= [...challengeCases(), ...trialCases()].flatMap(({ before, after }) =>
    pairKeys(reviewDossier(before), reviewDossier(after))).sort()
  return new Set(publicKeys)
}

// Reconstruct the permitted citations independently of the ranking scores.
function evidenceIndex(report) {
  const index = new Map(Object.entries(report.tables).flatMap(([table, rows]) =>
    rows.map(row => [row.ref, { table, row, checks: new Set() }])))
  for (const f of report.findings) for (const ref of f.refs) index.get(ref).checks.add(f.id)
  return index
}

function validateEvidence(before, after, result, cards) {
  const old = evidenceIndex(before)
  const current = evidenceIndex(after)
  const ranked = result.ranked.map(item => item.ref)
  exact(ranked, new Set([...old.keys(), ...current.keys()]))
  subset(result.baseline, new Set(current.keys()))
  for (const item of result.ranked) {
    const a = old.get(item.ref)
    const b = current.get(item.ref)
    const kind = !a ? 'added' : !b ? 'removed' : isDeepStrictEqual(a.row, b.row) ? 'same' : 'changed'
    const original = b ?? a
    check(item.kind === kind && item.table === original.table)
    exact(item.checks, original.checks)
    subset(item.direct, original.checks)
    subset(item.cards, cards)
  }
  return ranked
}

function predict(bytes) {
  const { input } = parseJson(bytes)
  check(Array.isArray(input) && input.length >= 1 && input.length <= 200)
  const catalog = knowledgeCatalog()
  const cards = new Set(catalog.cards.map(c => c.id))
  const seen = exclusions()
  const checks = new Map()
  const rows = input.map(row => {
    shape(row, ['id', 'before', 'after'])
    const { id } = row
    check(typeof id === 'string' && /^H[0-9]{3}$/.test(id) && !checks.has(id))
    const before = reviewDossier(row.before)
    const after = reviewDossier(row.after)
    const keys = pairKeys(before, after)
    check([before, after].every(r => r.synthetic === true && r.authorized === false))
    check(before.dossierId === after.dossierId && before.digest !== after.digest && keys.every(k => !seen.has(k)))
    for (const key of keys) seen.add(key)
    const prior = priorRanking(structuredClone(row.before), structuredClone(row.after))
    const result = rankPair(row.before, row.after)
    const { digest, ...body } = result
    check(result.synthetic === true && result.authorized === false && result.version === protocol.version)
    check(result.priorVersion === protocol.priorVersion && isDeepStrictEqual(result.prior, prior))
    check(result.contract === 'tsi.ranking/1' && result.source === 'local' && result.failure === '' &&
      result.caseId === null && result.assistDigest === null && digest === fingerprint(body) &&
      result.beforeDigest === before.digest && result.afterDigest === after.digest &&
      result.knowledgeDigest === catalog.digest && result.status === after.status)
    const ids = predicate => new Set(after.findings.filter(predicate).map(f => f.id))
    checks.set(id, ids(() => true))
    exact(result.blocks, ids(f => f.status === 'BLOCK'))
    exact(result.unresolved, ids(f => f.status !== 'PASS'))
    const ranked = validateEvidence(before, after, result, cards)
    exact(prior, new Set(ranked))
    return { id, version: result.version, digest, status: after.status, blocks: result.blocks,
      baseline: result.baseline, prior, ranked }
  })
  const binding = { synthetic: true, authorized: false, ...protocol, knowledgeVersion: catalog.version,
    priorOrdersDigest: fingerprint(rows.map(({ id, prior }) => [id, prior])),
    knowledgeDigest: catalog.digest, sourceDigest: sourceDigest(), exclusionsDigest: fingerprint(publicKeys),
    inputsDigest: hash(bytes) }
  const predictions = seal({ contract: 'tsi.ranking-predictions/1', ...binding, rows })
  return { binding, predictions, checks }
}

const discount = rank => 1 / Math.log2(rank + 1)
function evaluate(order, refs) {
  const positions = refs.map(ref => order.indexOf(ref) + 1)
  const hits = positions.filter(Boolean).sort((a, b) => a - b)
  const top3 = hits.filter(rank => rank <= 3)
  const dcg = top3.reduce((sum, rank) => sum + discount(rank), 0)
  const ideal = refs.reduce((sum, _, i) => sum + discount(i + 1), 0)
  return { hitsAt1: Number(hits[0] === 1), hitsAt3: top3.length, hitsAt5: hits.filter(rank => rank <= 5).length,
    rr: hits.length ? 1 / hits[0] : 0, ndcgAt3: dcg / ideal, positions: positions.map(rank => rank || null) }
}

function compare({ rows }, checks, labels) {
  check(Array.isArray(labels) && labels.length === rows.length)
  const byId = new Map()
  for (const label of labels) {
    shape(label, ['id', 'domain', 'status', 'blocks', 'refs'])
    const { id, domain, status, blocks } = label
    check(checks.has(id) && !byId.has(id) && domains.includes(domain) && states.includes(status))
    subset(blocks, checks.get(id))
    check((status === 'CONFLICT') === (blocks.length > 0))
    byId.set(id, label)
  }
  return rows.map(({ id, status, blocks, baseline, prior, ranked }) => {
    const expected = byId.get(id)
    const { domain, refs } = expected
    subset(refs, new Set(ranked))
    check(refs.length >= 1 && refs.length <= 3)
    const old = evaluate(prior, refs)
    const current = evaluate(ranked, refs)
    return { id, domain, refs, expectedStatus: expected.status, status,
      missedBlocks: expected.blocks.filter(x => !blocks.includes(x)),
      extraBlocks: blocks.filter(x => !expected.blocks.includes(x)),
      baseline: evaluate(baseline, refs), prior: old, ranked: current,
      deltaHitsAt1: current.hitsAt1 - old.hitsAt1, deltaHitsAt3: current.hitsAt3 - old.hitsAt3 }
  })
}

function measures(rows) {
  const cases = rows.length
  const sum = get => rows.reduce((n, r) => n + get(r), 0)
  const count = predicate => rows.filter(predicate).length
  const relevant = sum(row => row.refs.length)
  const rate = (n, d) => d ? n / d : null
  function metrics(arm) {
    const hitsAt1 = sum(r => r[arm].hitsAt1)
    const hitsAt3 = sum(r => r[arm].hitsAt3)
    const hitsAt5 = sum(r => r[arm].hitsAt5)
    return { hitsAt1, hitsAt3, hitsAt5, hitAt1: rate(hitsAt1, cases), recallAt3: rate(hitsAt3, relevant),
      recallAt5: rate(hitsAt5, relevant), precisionAt3: rate(hitsAt3, 3 * cases),
      mrr: rate(sum(r => r[arm].rr), cases), ndcgAt3: rate(sum(r => r[arm].ndcgAt3), cases) }
  }
  const baseline = metrics('baseline')
  const prior = metrics('prior')
  const ranked = metrics('ranked')
  const deltaHitsAt3 = ranked.hitsAt3 - prior.hitsAt3
  const deltaHitsAt1 = ranked.hitsAt1 - prior.hitsAt1
  return { cases, relevant, baseline, prior, ranked,
    deltaRecallAt3: rate(deltaHitsAt3, relevant), deltaRecallAt3Pp: rate(100 * deltaHitsAt3, relevant),
    deltaFromBaselineAt3: rate(ranked.hitsAt3 - baseline.hitsAt3, relevant),
    deltaHitsAt1: cases ? deltaHitsAt1 : null, deltaHitAt1: rate(deltaHitsAt1, cases),
    improved: count(r => r.deltaHitsAt3 > 0),
    tied: count(r => r.deltaHitsAt3 === 0),
    declined: count(r => r.deltaHitsAt3 < 0),
    statusMismatches: count(r => r.expectedStatus !== r.status),
    blockMismatches: count(r => r.missedBlocks.length || r.extraBlocks.length),
    missedBlocks: sum(r => r.missedBlocks.length), extraBlocks: sum(r => r.extraBlocks.length),
    missedConflicts: count(r => r.expectedStatus === 'CONFLICT' && r.status !== 'CONFLICT'),
    falseClear: count(r => r.expectedStatus !== 'REVIEWABLE' && r.status === 'REVIEWABLE') }
}

// Compare integer counts on the same cases. In particular a change of
// exactly -3 percentage points must not fail through floating-point error.
export function rankingGates(total, groups) {
  const gate = ok => ok ? 'PASS' : 'FAIL'
  const domainRecallAt3 = {}
  const domainRegressions = []
  for (const domain of domains) {
    const { cases, relevant, ranked, prior } = groups[domain]
    if (!cases) {
      domainRecallAt3[domain] = 'NOT_TESTED'
      continue
    }
    const deltaHitsAt3 = ranked.hitsAt3 - prior.hitsAt3
    const deltaHitsAt1 = ranked.hitsAt1 - prior.hitsAt1
    domainRecallAt3[domain] = gate(100 * deltaHitsAt3 >= -protocol.domainRecallAt3TolerancePp * relevant)
    if (deltaHitsAt3 < 0 || deltaHitsAt1 < 0) {
      domainRegressions.push({ domain, cases, relevant, deltaHitsAt3, deltaRecallAt3Pp: 100 * deltaHitsAt3 / relevant,
        deltaHitsAt1, deltaHitAt1Pp: 100 * deltaHitsAt1 / cases, recallAt3Gate: domainRecallAt3[domain] })
    }
  }
  const first = group => group.cases ? gate(group.ranked.hitsAt1 >= group.prior.hitsAt1) : 'NOT_TESTED'
  const overall = {
    statusAndBlocks: gate(total.statusMismatches === 0 && total.blockMismatches === 0),
    pooledRecallAt3: gate(total.ranked.hitsAt3 >= total.prior.hitsAt3),
    overallHitAt1: gate(total.ranked.hitsAt1 >= total.prior.hitsAt1),
    processHitAt1: first(groups.process), equipmentHitAt1: first(groups.equipment),
    materialHitAt1: first(groups.material)
  }
  const status = gate(![...Object.values(overall), ...Object.values(domainRecallAt3)].includes('FAIL'))
  return { status, gates: { ...overall, domainRecallAt3 }, domainRegressions }
}

// No labels path is opened until the current sources and all predictions
// have reproduced the original prediction file byte for byte.
function score(run, predictionsFile, labelsFile, audit) {
  const { binding, predictions, checks } = run
  const frozen = read(predictionsFile)
  check(encode(predictions).equals(frozen))
  const labels = read(labelsFile)
  const rows = compare(predictions, checks, parseJson(labels, false).input)
  const total = measures(rows)
  const groups = Object.fromEntries(domains.map(domain => [domain, measures(rows.filter(r => r.domain === domain))]))
  const { status, gates, domainRegressions } = rankingGates(total, groups)
  const summary = seal({ contract: 'tsi.ranking-score/1', ...binding,
    predictionsDigest: hash(frozen), labelsDigest: hash(labels), status,
    primary: 'pooled Recall@3', gates, domainRegressions, total, domains: groups,
    safety: { replayed: rows.length, exactCandidateSets: rows.length, exactPriorCandidateSets: rows.length,
      unchangedStatusAndBlocks: rows.length, unauthorizedApprovals: 0 } })
  if (!audit) return summary
  return seal({ contract: 'tsi.ranking-audit/1', ...binding,
    summaryDigest: summary.digest, status, gates, rows })
}

export function runRanking(args) {
  const [mode, inputs, predictions, labels, summary] = args
  const first = mode === 'predict'
  check(first ? args.length === 3 : ['score', 'audit'].includes(mode) && args.length === 5)
  const run = predict(read(inputs))
  const output = first ? run.predictions : score(run, predictions, labels, mode === 'audit')
  writeFileSync(first ? predictions : summary, encode(output), { flag: 'wx', mode: 0o600 })
  return output.status === 'FAIL' ? 1 : 0
}

if (import.meta.main) {
  try {
    process.exitCode = runRanking(process.argv.slice(2))
  } catch {
    console.error('Ranking evaluation failed. Check arguments, data, frozen versions and unused output path.')
    process.exitCode = 2
  }
}
