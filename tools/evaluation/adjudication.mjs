// SPDX-License-Identifier: Apache-2.0
import { createHash, createHmac } from 'node:crypto'
import { day, token } from '../../src/core/review.mjs'

const contract = 'tsi.adjudication/1'
const roles = ['A', 'B', 'C']
const statuses = ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT']
const reserved = new Set(['caseid', 'family', 'split', 'scenario', 'expected', 'expectedstatus',
  'groundtruth', 'critical', 'label', 'verdict', 'answer', 'prediction', 'predictedstatus'])
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const compare = (a, b) => (a.code > b.code) - (a.code < b.code)
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const group = name => name.normalize('NFKC').trim().toLowerCase()

function requireValue(ok, message) {
  if (!ok) throw new TypeError(message)
}

// Canonical JSON also prevents a hidden property or accessor from disappearing
// between the in-memory review and a saved key. Preserve array order.
function canonical(value, active = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value) || Number.isFinite(value)) return value
  const array = Array.isArray(value)
  requireValue((array || (object(value) && [null, Object.prototype].includes(Object.getPrototypeOf(value)))) &&
    !active.has(value), 'Expected JSON data')
  active.add(value)
  const keys = Object.keys(value)
  requireValue(Reflect.ownKeys(value).length === keys.length + Number(array) &&
    (!array || (keys.length === value.length && keys.every((key, i) => key === String(i)))), 'Invalid JSON fields')
  const read = key => canonical(Object.getOwnPropertyDescriptor(value, key).value, active)
  const result = array ? keys.map(read) : Object.fromEntries(keys.sort().map(key => [key, read(key)]))
  active.delete(value)
  return result
}

function fields(row, names) {
  requireValue(object(row) && Object.keys(row).length === names.length && names.every(k => Object.hasOwn(row, k)),
    'Invalid review fields')
}

function references(input) {
  const refs = new Set()
  function visit(value) {
    if (value === null || typeof value !== 'object') {
      requireValue(!statuses.includes(value), 'Outcome in blind input')
      return
    }
    for (const [name, item] of Object.entries(value)) {
      requireValue(!reserved.has(group(name).replace(/[\s_-]/g, '')), 'Labels or grouping in blind input')
      if (name === 'ref') {
        requireValue(token(item) && !refs.has(item), 'Invalid or duplicate evidence reference')
        refs.add(item)
      }
      visit(item)
    }
  }
  visit(input)
  requireValue(object(input) && refs.size, 'Expected evidence with references')
  return refs
}

// Reviewers receive their own sheets and the digest. The key, seed, other
// sheets and predictions remain with the coordinator. No labels are required.
export function prepareReview(cases, cutoff, seed) {
  requireValue(Array.isArray(cases) && cases.length && day(cutoff) && (token(seed) || Number.isSafeInteger(seed)),
    'Invalid cases, cutoff or seed')
  const groups = { family: new Map(), source: new Map() }
  const ids = new Set()
  const codes = new Set()
  const rows = canonical(cases).map(row => {
    fields(row, ['id', 'date', 'family', 'source', 'input'])
    const { id, date, input } = row
    requireValue(token(id) && !ids.has(group(id)) && day(date), 'Invalid or duplicate case')
    ids.add(group(id))
    references(input)
    const split = date < cutoff ? 'development' : 'holdout'
    for (const [field, seen] of Object.entries(groups)) {
      requireValue(token(row[field]), 'Missing group')
      const value = group(row[field])
      requireValue(!seen.has(value) || seen.get(value) === split, 'Cross-split group')
      seen.set(value, split)
    }
    const evidence = hash(input)
    const keys = roles.map(role => {
      const code = 'T-' + createHmac('sha256', JSON.stringify(seed)).update(role + evidence).digest('hex').slice(0, 24)
      requireValue(!codes.has(code), 'Duplicate evidence or code collision')
      codes.add(code)
      return [role, code]
    })
    return { ...row, split, codes: Object.fromEntries(keys) }
  })
  rows.sort((a, b) => (a.id > b.id) - (a.id < b.id))
  const key = canonical({ contract, cutoff, cases: rows })
  const digest = hash(key)
  const sheet = role => rows.map(r => ({ code: r.codes[role], input: structuredClone(r.input) })).sort(compare)
  return { digest, key: { ...key, digest }, sheets: { A: sheet('A'), B: sheet('B') } }
}

function checkedRefs(refs, available, required) {
  requireValue(Array.isArray(refs) && (!required || refs.length) && new Set(refs).size === refs.length &&
    refs.every(ref => available.has(ref)), 'Invalid evidence citations')
  return refs.sort()
}

function score(rows, byId) {
  const s = { total: rows.length, pending: 0, disputed: 0, agreed: 0, adjudicated: 0, resolved: 0,
    predicted: 0, scored: 0, exact: 0, conflictMisses: 0, criticalMisses: 0, falsePasses: 0,
    severeFalsePasses: 0, falseRejections: 0, needsReview: 0, referenceHits: 0, referenceTotal: 0,
    referencePredicted: 0, coverage: null }
  for (const { id, state, status, critical, refs, prediction } of rows) {
    s[state]++
    if (prediction) s.predicted++
    if (status) s.resolved++
    if (!status || !prediction) continue
    s.scored++
    if (status === prediction.status) s.exact++
    if (status === 'CONFLICT' && prediction.status !== 'CONFLICT') s.conflictMisses++
    if (critical && prediction.status !== 'CONFLICT') s.criticalMisses++
    if (status !== 'REVIEWABLE' && prediction.status === 'REVIEWABLE') s.falsePasses++
    if (critical && prediction.status === 'REVIEWABLE') s.severeFalsePasses++
    if (status === 'REVIEWABLE' && prediction.status === 'CONFLICT') s.falseRejections++
    if (prediction.status === 'NEEDS_REVIEW') s.needsReview++
    // Preserve raw votes, including scope differences, for adjudication.
    // A scope-only match should not earn a point for finding evidence.
    const request = byId.get(id).input.scope?.ref
    const cited = new Set(prediction.refs.filter(ref => ref !== request))
    const evidence = refs.filter(ref => ref !== request)
    s.referenceHits += evidence.filter(ref => cited.has(ref)).length
    s.referenceTotal += evidence.length
    s.referencePredicted += cited.size
  }
  if (s.total) s.coverage = s.scored / s.total
  return s
}

export function evaluateReview(key, submissions = {}, predictions = []) {
  const { digest, ...data } = canonical(key)
  requireValue(data.contract === contract && digest === hash(data), 'Review key digest mismatch')
  const submitted = canonical(submissions)
  requireValue(object(submitted) && Object.keys(submitted).every(r => roles.includes(r)) &&
    Array.isArray(predictions), 'Invalid review submissions')
  const byId = new Map(data.cases.map(row => [row.id, {
    ...row, available: references(row.input), votes: { A: null, B: null, C: null }, prediction: null
  }]))
  const reviewers = new Set()
  function read(role, eligible) {
    if (!Object.hasOwn(submitted, role)) return
    const packet = submitted[role]
    fields(packet, ['reviewer', 'digest', 'answers'])
    const { reviewer, answers } = packet
    requireValue(token(reviewer) && /^[A-Za-z][A-Za-z0-9_-]{0,23}$/.test(reviewer) &&
      !reviewers.has(group(reviewer)), 'Invalid or repeated reviewer')
    reviewers.add(group(reviewer))
    requireValue(packet.digest === digest && Array.isArray(answers), 'Invalid answers or digest mismatch')
    const index = new Map(eligible.map(row => [row.codes[role], row]))
    for (const answer of answers) {
      fields(answer, ['code', 'status', 'critical', 'refs'])
      const { code, status, critical, refs } = answer
      const row = index.get(code)
      requireValue(row && !row.votes[role] && statuses.includes(status) && typeof critical === 'boolean' &&
        (!critical || status === 'CONFLICT'), 'Unknown, duplicate or invalid vote')
      row.votes[role] = { status, critical, refs: checkedRefs(refs, row.available, true) }
    }
  }
  const cases = [...byId.values()]
  read('A', cases)
  read('B', cases)
  const conflicts = cases.filter(({ votes: { A, B } }) => A && B && JSON.stringify(A) !== JSON.stringify(B))
  read('C', conflicts)
  const disputes = conflicts.filter(r => !r.votes.C).map(r => ({ code: r.codes.C, input: r.input })).sort(compare)

  for (const prediction of canonical(predictions)) {
    fields(prediction, ['id', 'status', 'refs'])
    const row = byId.get(prediction.id)
    requireValue(row && !row.prediction && statuses.includes(prediction.status), 'Invalid or duplicate prediction')
    checkedRefs(prediction.refs, row.available, false)
    row.prediction = prediction
  }
  const rows = cases.map(({ id, split, votes, prediction }) => {
    const { A, B, C } = votes
    const state = !A || !B ? 'pending' : C ? 'adjudicated' : JSON.stringify(A) === JSON.stringify(B) ? 'agreed' : 'disputed'
    const verdict = C ?? (state === 'agreed' ? A : { status: null, critical: null, refs: [] })
    return { id, split, state, votes, ...verdict, prediction }
  })
  const scores = Object.fromEntries(['development', 'holdout'].map(split =>
    [split, score(rows.filter(r => r.split === split), byId)]))
  return { digest, scores, rows, disputes }
}
