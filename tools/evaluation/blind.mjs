// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { day, token } from '../../src/core/review.mjs'

const statuses = ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT']
const splits = ['development', 'holdout']
const reserved = new Set(['expected', 'expectedstatus', 'critical', 'split', 'scenario',
  'groundtruth', 'label', 'verdict', 'answer', 'prediction'])
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const plain = value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value))

// Ignore JSON object key order for duplicate detection. Array order is part of the evidence.
function facts(value, active = new Set()) {
  if (value === null || typeof value === 'boolean' || Number.isFinite(value)) return value
  if (typeof value === 'string' && !statuses.includes(value)) return value
  const array = Array.isArray(value)
  if ((!array && !plain(value)) || active.has(value)) throw new TypeError('Expected JSON facts only')
  active.add(value)
  const keys = Object.keys(value).sort()
  if (array && keys.length !== value.length) throw new TypeError('Expected a dense JSON array')
  for (const key of keys) {
    if (reserved.has(key.replace(/[_-]/g, '').toLowerCase())) throw new TypeError('Label in blind input')
  }
  const copy = array ? Array.from(value, x => facts(x, active))
    : Object.fromEntries(keys.map(key => [key, facts(value[key], active)]))
  active.delete(value)
  return copy
}

function checkReference(row, ids) {
  if (!token(row?.id) || ids.has(row.id) || !statuses.includes(row.expected) ||
      typeof row.critical !== 'boolean' || (row.critical && row.expected !== 'CONFLICT')) {
    throw new TypeError('Invalid reference or duplicate case ID')
  }
  ids.add(row.id)
}

// Keep the private key and seed separate from the sheets. Codes depend only on
// the seed and evidence, never on labels, dates, split membership or case IDs.
export function makeBlindSet(cases, cutoff, seed) {
  if (!Array.isArray(cases) || !cases.length || !day(cutoff) ||
      !(token(seed) || Number.isSafeInteger(seed))) throw new TypeError('Invalid cases, cutoff or seed')
  const groups = { source: new Map(), family: new Map() }
  const ids = new Set()
  const codes = new Set()
  const rows = []
  for (const row of cases) {
    checkReference(row, ids)
    if (!day(row.date) || !plain(row.input) || !Object.keys(row.input).length) {
      throw new TypeError('Expected a valid date and a non-empty case input')
    }
    const split = row.date < cutoff ? 'development' : 'holdout'
    for (const [field, seen] of Object.entries(groups)) {
      if (!token(row[field])) throw new TypeError('Missing ' + field)
      const group = row[field].normalize('NFKC').toLowerCase()
      if (seen.has(group) && seen.get(group) !== split) throw new TypeError('Cross-split ' + field)
      seen.set(group, split)
    }
    const evidence = hash(facts(row.input))
    const code = 'T-' + hash([seed, evidence]).slice(0, 20)
    if (codes.has(code)) throw new TypeError('Duplicate evidence or code collision')
    codes.add(code)
    const { id, expected, critical, date, source, family } = row
    // Keep original key order on the sheet, e.g. for a source-specific fingerprint.
    rows.push({ sheet: { code, input: structuredClone(row.input) },
      record: { reference: { code, id, split, expected, critical }, date, source, family, evidence } })
  }
  rows.sort((a, b) => (a.sheet.code > b.sheet.code) - (a.sheet.code < b.sheet.code))
  return { sheets: rows.map(r => r.sheet), key: rows.map(r => r.record.reference),
    digest: hash(['tsi.blind/1', cutoff, rows.map(r => r.record)]) }
}

function score(rows, responses) {
  const confusion = Object.fromEntries(statuses.map(label =>
    [label, Object.fromEntries(statuses.map(s => [s, 0]))]))
  const result = { total: rows.length, exact: 0, criticalMisses: 0, severeFalsePasses: 0,
    falseRejections: 0, needsReview: 0, confusion, timed: 0, medianSeconds: null }
  const times = []
  for (const { code, expected, critical } of rows) {
    const { status, seconds } = responses.get(code)
    confusion[expected][status]++
    if (status === expected) result.exact++
    if (critical && status !== 'CONFLICT') result.criticalMisses++
    if (critical && status === 'REVIEWABLE') result.severeFalsePasses++
    if (expected === 'REVIEWABLE' && status === 'CONFLICT') result.falseRejections++
    if (status === 'NEEDS_REVIEW') result.needsReview++
    if (seconds !== undefined) times.push(seconds)
  }
  result.timed = times.length
  // Never attribute a median to a split with unreported durations.
  if (times.length && times.length === rows.length) {
    times.sort((a, b) => a - b)
    const mid = Math.floor(times.length / 2)
    result.medianSeconds = times.length % 2 ? times[mid] : times[mid - 1] / 2 + times[mid] / 2
  }
  return result
}

export function scoreBlindSet(key, answers) {
  if (!Array.isArray(key) || !key.length || !Array.isArray(answers)) {
    throw new TypeError('Expected reference and answer arrays')
  }
  const ids = new Set()
  const codes = new Set()
  const responses = new Map()
  for (const row of key) {
    checkReference(row, ids)
    if (!splits.includes(row.split) || !token(row.code) || codes.has(row.code)) {
      throw new TypeError('Invalid split or duplicate reference code')
    }
    codes.add(row.code)
  }
  for (const row of answers) {
    if (!codes.has(row?.code) || responses.has(row.code) || !statuses.includes(row.status) ||
        (Object.hasOwn(row, 'seconds') && (!Number.isFinite(row.seconds) || row.seconds < 0))) {
      throw new TypeError('Unknown, duplicate or invalid answer')
    }
    responses.set(row.code, row)
  }
  if (responses.size !== codes.size) throw new TypeError('Missing answers')
  return Object.fromEntries(splits.map(s => [s, score(key.filter(row => row.split === s), responses)]))
}
