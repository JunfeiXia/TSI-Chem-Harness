// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { types } from 'node:util'
import { day } from './review.mjs'
import { fields, validId } from './project-fields.mjs'

export const flags = Object.freeze({ synthetic: true, authorized: false, humanEvaluation: null, simulatedReview: null })
export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const compare = (a, b) => (a > b) - (a < b)
export const systems = ['ERP', 'MES', 'LIMS', 'ELN', 'QMS']
export const preferred = { organization: 'ERP', site: 'ERP', supplier: 'ERP', line: 'MES',
  equipment: 'MES', inspection: 'QMS', material: 'ERP', project: 'ELN' }
export const kinds = Object.keys(preferred)
export const sourceKey = r => [r.tenant, r.kind, r.system, r.space, r.code].join('/')
export const masterKey = r => [r.tenant, r.kind, r.id].join('/')
export const rank = r => preferred[r.kind] === r.system ? -1 : systems.indexOf(r.system)

function requireShape(ok) {
  if (!ok) throw new TypeError('主数据结构、标识、日期或规模无效')
}

function table(input, max, normalize) {
  requireShape(!types.isProxy(input) && Array.isArray(input) && input.length <= max &&
    Object.getPrototypeOf(input) === Array.prototype && Reflect.ownKeys(input).length === input.length + 1)
  return Array.from({ length: input.length }, (_, i) => {
    const d = Object.getOwnPropertyDescriptor(input, i)
    requireShape(d?.enumerable && 'value' in d)
    return normalize(d.value)
  })
}

const reference = 'kind system space code'
const identity = 'tenant ' + reference
const details = 'version from until state name amount unit links'
const validRef = r => kinds.includes(r.kind) && systems.includes(r.system) && validId(r.space) &&
  typeof r.code === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(r.code)
const validText = s => s === null || (typeof s === 'string' && s.length <= 180 &&
  s.isWellFormed() && !/[\u0000-\u001f\u007f]/.test(s))

export function coordinate(value) {
  const row = fields(value, identity)
  requireShape(validId(row.tenant) && validRef(row))
  return row
}

function timed(value, extra) {
  const row = fields(value, identity + ' ' + extra)
  requireShape(validId(row.tenant) && validRef(row) && day(row.from) && day(row.until) && row.from <= row.until)
  return row
}

// An export may bind a whole partition to one system instance. Never allow
// data rows to override that boundary. Partition order has no business meaning.
function flatten(value) {
  if (!value || typeof value !== 'object' || types.isProxy(value) ||
      Object.getOwnPropertyDescriptor(value, 'contract')?.value !== 'tsi.master-sources/1') return value
  const { synthetic, asOf, mappings, sources } = fields(value, 'contract synthetic asOf mappings sources')
  let total = 0
  const records = table(sources, 50000, input => {
    const { tenant, system, space, rows } = fields(input, 'tenant system space rows')
    requireShape(validId(tenant) && validId(space) && systems.includes(system))
    const items = table(rows, 50000, source => {
      requireShape(++total <= 50000)
      return { tenant, system, space, ...fields(source, 'kind code ' + details) }
    })
    requireShape(items.length > 0)
    return items
  }).flat()
  return { contract: 'tsi.master-input/1', synthetic, asOf, mappings, records }
}

export function masterRows(value) {
  const input = fields(flatten(value), 'contract synthetic asOf mappings records')
  requireShape(input.contract === 'tsi.master-input/1' && input.synthetic === true && day(input.asOf))
  let links = 0
  const mappings = table(input.mappings, 50000, v => {
    const m = timed(v, 'id from until')
    requireShape(validId(m.id) && (m.kind !== 'organization' || m.id === m.tenant))
    return m
  })
  const records = table(input.records, 50000, v => {
    const r = timed(v, details)
    requireShape(Number.isSafeInteger(r.version) && r.version > 0 && ['active', 'withdrawn'].includes(r.state) &&
      validText(r.name) && validText(r.amount) && validText(r.unit))
    r.links = table(r.links, 128, x => {
      const ref = fields(x, reference)
      requireShape(++links <= 400000 && validRef(ref))
      return ref
    }).sort((a, b) => compare(sourceKey(a), sourceKey(b)))
    return r
  })
  requireShape(records.length + mappings.length > 0)
  return { contract: input.contract, synthetic: true, asOf: input.asOf, mappings, records }
}

export const masterBatches = inputs => table(inputs, 1000, masterRows)

export function normalizeInput(value) {
  const input = masterRows(value)
  const { mappings, records } = input
  // Preserve duplicate multiplicity in the input digest without counting
  // the same business fact twice. Array order is never a tiebreaker.
  const groups = new Map()
  let duplicates = 0
  function collect(rows, type) {
    const digests = []
    const seen = new Set()
    for (const row of rows) {
      const key = sourceKey(row)
      const digest = hash(row)
      digests.push(digest)
      if (seen.has(digest)) { duplicates++; continue }
      seen.add(digest)
      if (!groups.has(key)) {
        const { tenant, kind, system, space, code } = row
        groups.set(key, { identity: { tenant, kind, system, space, code }, mappings: [], records: [] })
      }
      groups.get(key)[type].push({ ...row, digest })
    }
    return digests.sort()
  }
  const { contract, synthetic, asOf } = input
  const inputDigest = hash({ contract, synthetic, asOf,
    mappings: collect(mappings, 'mappings'), records: collect(records, 'records') })
  return { groups, inputDigest, asOf, duplicates, mappings: mappings.length, records: records.length }
}

// A material's quantity is the declared package amount. No mass/volume,
// concentration, yield or density conversion can be inferred from an ID.
const units = new Map([['mg', ['g', -3]], ['g', ['g', 0]], ['kg', ['g', 3]],
  ['mL', ['mL', 0]], ['L', ['mL', 3]], ['pcs', ['pcs', 0]]])
export function quantity(row, issues) {
  const { amount, unit } = row
  if (row.kind !== 'material') {
    if (amount !== null || unit !== null) issues.add('UNEXPECTED_QUANTITY')
    return null
  }
  const target = units.get(unit)
  if (!target) issues.add('INVALID_UNIT')
  if (!amount || !/^(0|[1-9][0-9]{0,8})(\.[0-9]{1,6})?$/.test(amount) ||
      !/[1-9]/.test(amount) || (unit === 'pcs' && /\.[0-9]*[1-9]/.test(amount))) {
    issues.add('INVALID_AMOUNT')
    return null
  }
  if (!target) return null
  const [whole, fraction = ''] = amount.split('.')
  const digits = BigInt(whole + fraction.padEnd(6, '0')) * 10n ** BigInt(3 + target[1])
  const decimal = (digits % 1000000000n).toString().padStart(9, '0').replace(/0+$/, '')
  return { amount: String(digits / 1000000000n) + (decimal ? '.' + decimal : ''), unit: target[0] }
}
