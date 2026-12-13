// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import schema from '../providers/intake.json' with { type: 'json' }
import { reviewLibrary } from '../providers/knowledge.mjs'
import { day } from './review.mjs'
import { fingerprint } from './transfer.mjs'

export const snapshot = '2026-12-13'

// Pin the intake boundary and rule implementation independently of the cards.
// Never open a path supplied in a query, finding or card. Normalize CRLF for
// Windows checkouts. A missing, linked or changed file invalidates the bundle.
const rules = {
  'src/providers/intake.json': '9447cb15771c9ed57dd247b02483984dcb243be5dd1e14d4f0dca86aab4d095b',
  'src/intake.mjs': '254375500a702aeb06de941d37bc846505cafd06d899ba1c3e9a413cdbe4fb7a',
  'src/core/multilot.mjs': 'ada825fecabc4d336cb9dbc8ce9f33d185f20dcba420a742617bd962502bfb1e',
  'src/core/verification.mjs': 'b0e07ce1fe603686a2c5d29f230ca2a927843b8c5f288242b46a9d9908534131',
  'src/core/handoff.mjs': 'faa2893ead03363cd5e6b22c98fba45ed2d0c332e9d3907cf3c599e444161add'
}
const previous = {
  '1.0.0': '3877b0617b0a44479feac24f0c8b8b6ff3961a99288cad84959f08135a3853d9',
  '1.1.0': '0b1e7b77d91efe16e008e7d985afb605d9e6c51d1e8c30b76c97f175446f4803'
}
const editions = { ...previous, '1.2.0': '15173caad1d141da93179217296a4dbe81fcbaa5cfdc2bbdf5c4cae5cd77c847' }

function verifiedText(path, digest) {
  try {
    const url = new URL('../../' + path, import.meta.url)
    const stat = lstatSync(url)
    if (!stat.isFile() || stat.size > 1024 * 1024) return null
    const text = readFileSync(url, 'utf8').replaceAll('\r\n', '\n')
    if (createHash('sha256').update(text).digest('hex') === digest) return text
  } catch {
    // Return only the published source identity and verification status.
  }
  return null
}

const texts = new Map(Object.entries(rules).map(([path, digest]) => [path, verifiedText(path, digest)]))
const sources = Object.entries(rules).map(([path, digest]) => ({ path, digest, verified: texts.get(path) !== null }))
const verified = sources.every(s => s.verified)
const fields = new Set(schema.sheets.flatMap(s => s.columns.map(c => s.key + '.' + c.key)))
const library = reviewLibrary()
const versions = Map.groupBy(library.revisions, c => c.version)
const histories = Map.groupBy(library.revisions, c => c.id)
const intact = versions.size === Object.keys(editions).length &&
  Object.entries(editions).every(([version, digest]) =>
    versions.has(version) && fingerprint(versions.get(version)) === digest)

// Supersession is permanent from the successor's start day. Never fall back
// to an older revision if the replacement expires, is withdrawn or fails.
export function revisionState(card, successor, asOf) {
  if (!day(asOf) || !day(card.validFrom) || !day(card.validUntil) || card.validFrom > card.validUntil ||
      (card.withdrawnOn !== null && !day(card.withdrawnOn))) throw new TypeError('Invalid knowledge date')
  if (successor && (successor.id !== card.id || successor.supersedes !== card.version ||
      !day(successor.validFrom) || successor.validFrom <= card.validFrom)) {
    throw new TypeError('Invalid knowledge succession')
  }
  if (asOf < card.validFrom) return 'not_yet_effective'
  if (successor && successor.validFrom <= asOf) return 'superseded'
  if (card.withdrawnOn && card.withdrawnOn <= asOf) return 'withdrawn'
  if (asOf > card.validUntil) return 'expired'
  return 'active'
}

function eligibility(card, scope) {
  if (card.status !== 'reference' || card.trust !== 'synthetic_rule' || card.authorized !== false ||
      card.synthetic !== true || card.scope.contract !== schema.contract || card.scope.kind !== 'synthetic' ||
      scope.contract !== card.scope.contract || scope.kind !== card.scope.kind) return 'out_of_scope'
  const [path, symbol, extra] = card.source.split('#')
  if (!verified || extra !== undefined || !texts.get(path)?.includes('function ' + symbol + '(') ||
      !card.fields.length || card.fields.some(k => !fields.has(k) || !card.tables.includes(k.split('.')[0]))) {
    return 'invalid_source'
  }
  return 'active'
}

export function catalogAt(asOf, scope, version = asOf < snapshot ? '1.1.0' : library.version) {
  if (!day(asOf)) throw new TypeError('Invalid knowledge date')
  if (version !== '1.1.0' && version !== library.version) throw new TypeError('Invalid knowledge version')
  if (!intact) throw new TypeError('Invalid knowledge edition')
  const published = version === '1.1.0' ? previous : editions
  const cards = []
  const excluded = []
  for (const entries of histories.values()) {
    for (const [i, card] of entries.entries()) {
      if (!Object.hasOwn(published, card.version)) continue
      const successor = entries[i + 1]
      let state = revisionState(card, successor, asOf)
      if (state === 'active') state = eligibility(card, scope)
      if (state !== 'active') {
        const { id, version, validFrom, validUntil, withdrawnOn } = card
        excluded.push({ id, version, state, validFrom, validUntil, withdrawnOn,
          supersededBy: state === 'superseded' ? successor.version : null })
        continue
      }
      cards.push({ ...card, state, sourceVerified: true, sourceDigest: rules[card.source.split('#')[0]],
        revisionDigest: fingerprint(card) })
    }
  }
  const body = { contract: library.contract, version, asOf, scope,
    synthetic: true, authorized: false, trust: 'synthetic_rule', sources, editions: published, cards, excluded }
  return structuredClone({ ...body, digest: fingerprint(body) })
}
