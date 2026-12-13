// SPDX-License-Identifier: Apache-2.0
import { isDeepStrictEqual, types } from 'node:util'
import { trialCases } from '../providers/trial.mjs'
import { rankEvidence } from './ranking.mjs'
import { validateAssist } from './assistant.mjs'
import { fingerprint } from './transfer.mjs'

// Public regression only. No assignment, ballot, scripted vote or proxy.
function replayIndex(receipts) {
  const invalid = () => { throw new TypeError('Invalid public benchmark receipts') }
  if (types.isProxy(receipts) || !Array.isArray(receipts) || receipts.length > 54 ||
      Reflect.ownKeys(receipts).length !== receipts.length + 1) invalid()
  const index = new Map()
  for (let i = 0; i < receipts.length; i++) {
    const receipt = validateAssist(Object.getOwnPropertyDescriptor(receipts, i)?.value)
    if (!receipt.caseId.startsWith('T') || index.has(receipt.caseId) || receipt.source === 'local') invalid()
    index.set(receipt.caseId, receipt)
  }
  return index
}

function measure(refs, order) {
  const top = order.slice(0,3)
  const count = n => order.slice(0,n).filter(ref => refs.includes(ref)).length
  return { top, first: count(1), hits: count(3), five: count(5), missed: refs.filter(ref => !top.includes(ref)) }
}

function aggregate(rows, from = 'prior', to = 'local') {
  if (!rows.length) return null
  const sum = fn => rows.reduce((n, row) => n + fn(row), 0)
  const relevant = sum(r => r.refs.length)
  const metrics = key => {
    const hits = sum(r => r[key].hits)
    return { first: sum(r => r[key].first), hits, five: sum(r => r[key].five), recallAt3: hits / relevant }
  }
  const before = metrics(from)
  const after = metrics(to)
  const outcome = n => sum(r => Number(Math.sign(r[to].hits - r[from].hits) === n))
  return { cases: rows.length, relevant, before, after,
    deltaRecallAt3: (after.hits - before.hits) / relevant,
    improved: outcome(1), tied: outcome(0), declined: outcome(-1),
    exact: sum(r => Number(r.exact)), missedBlocks: sum(r => r.missedBlocks.length) }
}

export function autoBenchmark(receipts = []) {
  const supplied = replayIndex(receipts)
  const cases = trialCases()
  const rows = cases.map(({ id, route, plant, system, expected }) => {
    const r = rankEvidence(id)
    const replay = supplied.has(id) ? rankEvidence(id, supplied.get(id)) : null
    if (replay && (replay.status !== r.status || !isDeepStrictEqual(replay.blocks, r.blocks) ||
      !isDeepStrictEqual(replay.unresolved, r.unresolved) || !isDeepStrictEqual(replay.prior, r.prior) ||
      !isDeepStrictEqual(replay.ranked.map(x => x.ref).sort(), r.prior.toSorted()))) {
      throw new Error('Replay changed reference facts')
    }
    const exact = r.status === expected.status && isDeepStrictEqual(r.blocks, expected.blocks) &&
      isDeepStrictEqual(r.unresolved, expected.unresolved)
    const refs = expected.refs
    return { id, route, plant, system, status: r.status, exact, refs,
      missedBlocks: expected.blocks.filter(b => !r.blocks.includes(b)),
      prior: measure(refs, r.prior), local: measure(refs, r.ranked.map(x => x.ref)),
      digest: r.digest, source: replay?.source ?? null, failure: replay?.failure || null,
      replay: replay ? measure(refs, replay.ranked.map(x => x.ref)) : null, replayDigest: replay?.digest ?? null }
  })
  const paired = rows.filter(r => r.replay)
  const model = paired.filter(r => r.source === 'model')
  const groups = Object.fromEntries(['route','plant','system','status'].map(key =>
    [key, Object.fromEntries([...Map.groupBy(rows, row => row[key])].map(([value, subset]) =>
      [value, aggregate(subset)]))]))
  const body = { contract: 'tsi.auto-benchmark/1', synthetic: true, authorized: false,
    suite: 'public-T', suiteDigest: fingerprint(cases), evaluationMode: 'automated',
    humanEvaluation: null, simulatedReview: null,
    priorVersion: '1.0.0', version: '1.1.1', total: aggregate(rows), groups,
    assistance: paired.length ? { received: paired.length, model: model.length, fallback: paired.length - model.length,
      includingFallback: aggregate(paired,'local','replay'), modelOnly: aggregate(model,'local','replay') } : null,
    rows }
  return { ...body, digest: fingerprint(body) }
}
