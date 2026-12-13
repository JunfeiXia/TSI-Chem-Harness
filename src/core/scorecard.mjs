// SPDX-License-Identifier: Apache-2.0
import { fingerprint } from './transfer.mjs'
import { reviewOutcome } from './change-control.mjs'
import { challengeCases } from '../providers/challenge.mjs'
import { caseReview, challengeIds } from '../batch.mjs'

const states = ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT']
const groups = ['supplier', 'equipment', 'line', 'compound']
const difference = (a, b) => a.filter(id => !b.includes(id)).sort()
const measure = (count, total) => ({ count, total, rate: total ? count / total : null })
const check = ok => { if (!ok) throw new Error('Invalid or incomplete batch records') }

export function batchPredictions() {
  return challengeIds().map(id => {
    const { after, change } = caseReview(id)
    const blocks = after.findings.filter(f => f.status === 'BLOCK').map(f => f.id).sort()
    const recheck = change.tasks.filter(t => !t.opinion).map(t => t.id).sort()
    const retained = change.tasks.filter(t => t.opinion).map(t => t.id).sort()
    check(!change.authorized && change.recheck === recheck.length && change.retained === retained.length &&
      change.tasks.every(t => !t.opinion || (t.disposition === 'RETAINED' &&
        t.opinion.version === 3 && t.opinion.verdict === 'ACCEPT' && t.opinion.digest === t.digest)))
    return { id, digest: after.digest, status: after.status, blocks, unresolved: change.unresolved.toSorted(),
      recheck, retained }
  })
}

// A scheduling exercise, isolated from the predictions and the oracle.
// Deliberately leave B missing, change a verdict or change only a citation.
// These counts are workflow checks, never inter-rater reliability estimates.
function simulatePair(item) {
  const n = Number(item.id.slice(1)) % 6
  const base = item.after.tables.scope[0].ref
  const extra = item.after.tables.steps[0].ref
  const A = { status: 'NEEDS_REVIEW', refs: [base] }
  const B = n === 0 ? undefined : { status: n === 1 ? 'REVIEWABLE' : A.status,
    refs: n === 3 ? [base, extra].sort() : [base] }
  const { independent } = reviewOutcome({ A, B })
  return { mode: 'scripted', independent,
    cause: independent === 'DISPUTED' ? (A.status !== B.status ? 'verdict' : 'citation') : null }
}

function compare(item, guess) {
  const { id, title, split, group, expected } = item
  const { after, change } = caseReview(id)
  const tasks = change.tasks.map(t => t.id)
  const checkIds = after.findings.map(f => f.id)
  check(guess.digest === after.digest && groups.includes(group) && ['dev', 'holdout'].includes(split))
  function subset(a, domain) {
    check(Array.isArray(a) && a.length <= domain.length &&
      Array.from(a).every((k, i) => Object.hasOwn(a, i) && domain.includes(k)) &&
      new Set(a).size === a.length)
  }
  for (const record of [expected, guess]) {
    check(states.includes(record.status))
    subset(record.recheck, tasks)
    subset(record.unresolved, checkIds)
    subset(record.blocks, record.unresolved)
    check(record.status === (record.blocks.length ? 'CONFLICT' :
      record.unresolved.length ? 'NEEDS_REVIEW' : 'REVIEWABLE'))
  }
  subset(guess.retained, tasks)
  check(guess.retained.length + guess.recheck.length === tasks.length &&
    guess.retained.every(t => !guess.recheck.includes(t)))
  const errors = {
    missedBlocks: difference(expected.blocks, guess.blocks),
    extraBlocks: difference(guess.blocks, expected.blocks),
    missing: difference(expected.unresolved, guess.unresolved),
    extra: difference(guess.unresolved, expected.unresolved),
    wrongCarry: difference(expected.recheck, guess.recheck),
    extraReview: difference(guess.recheck, expected.recheck)
  }
  const exact = expected.status === guess.status && Object.values(errors).every(list => !list.length)
  return { id, title, split, group, expected, actual: structuredClone(guess), errors, exact, dual: simulatePair(item) }
}

function metrics(rows) {
  const count = matches => rows.filter(matches).length
  const sum = value => rows.reduce((n, row) => n + value(row), 0)
  const matrix = Object.fromEntries(states.map(a => [a, Object.fromEntries(states.map(b => [b,
    count(r => r.expected.status === a && r.actual.status === b)]))]))
  const clean = count(r => r.expected.status === 'REVIEWABLE')
  const conflict = count(r => r.expected.status === 'CONFLICT')
  const need = sum(r => r.expected.recheck.length)
  const tasks = sum(r => r.actual.retained.length + r.actual.recheck.length)
  return {
    cases: rows.length, tasks, matrix,
    exact: measure(count(r => r.exact), rows.length),
    status: measure(count(r => r.expected.status === r.actual.status), rows.length),
    missedConflicts: measure(conflict - matrix.CONFLICT.CONFLICT, conflict),
    missedBlocks: measure(sum(r => r.errors.missedBlocks.length), sum(r => r.expected.blocks.length)),
    extraBlocks: measure(sum(r => r.errors.extraBlocks.length), sum(r => r.actual.blocks.length)),
    falseClear: measure(matrix.CONFLICT.REVIEWABLE + matrix.NEEDS_REVIEW.REVIEWABLE, rows.length - clean),
    falseAlarm: measure(clean - matrix.REVIEWABLE.REVIEWABLE, clean),
    wrongCarry: measure(sum(r => r.errors.wrongCarry.length), need),
    extraReview: measure(sum(r => r.errors.extraReview.length), tasks - need),
    scriptedDisputes: measure(count(r => r.dual.independent === 'DISPUTED'),
      count(r => r.dual.independent !== 'PENDING')),
    missingPairs: count(r => r.dual.independent === 'PENDING'),
    citationOnly: count(r => r.dual.cause === 'citation')
  }
}

function score(predictions, suite) {
  check(Array.isArray(predictions) && predictions.length === suite.length)
  const byId = new Map()
  for (const [i, p] of predictions.entries()) {
    check(Object.hasOwn(predictions, i) && p && typeof p.id === 'string')
    byId.set(p.id, p)
  }
  check(byId.size === suite.length && suite.every(c => byId.has(c.id)))
  const rows = suite.map(c => compare(c, byId.get(c.id)))
  const slices = (field, names) => Object.fromEntries(names.map(name =>
    [name, metrics(rows.filter(row => row[field] === name))]))
  const total = metrics(rows)
  const body = { contract: 'tsi.scorecard/1', synthetic: true, authorized: false,
    suiteDigest: fingerprint(suite), predictionDigest: fingerprint(rows.map(r => r.actual)),
    status: rows.every(row => row.exact) ? 'PASS' : 'FAIL',
    total, groups: slices('group', groups), splits: slices('split', ['dev', 'holdout']), rows }
  return { ...body, digest: fingerprint(body) }
}

export function scoreBatch(predictions) {
  return score(predictions, challengeCases())
}

// Reproduce the first pass without changing inputs, rules or predictions.
// K013 was originally labelled as a gap. The existing handoff contract
// classifies a different assay method as an interface conflict.
export function initialScorecard(predictions) {
  const suite = challengeCases()
  const original = suite.find(c => c.id === 'K013').expected
  original.status = 'NEEDS_REVIEW'
  original.blocks = []
  check(fingerprint(suite) === 'd0837abd13b85c73b5614c722c1b38e64bd8a94e34a02d0c193e28efcebc59a8')
  return score(predictions, suite)
}

export function evaluateBatch() {
  return scoreBatch(batchPredictions())
}
