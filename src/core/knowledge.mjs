// SPDX-License-Identifier: Apache-2.0
import { types } from 'node:util'
import { catalogAt, snapshot } from './knowledge-policy.mjs'

const scope = { contract: 'tsi.intake/1', kind: 'synthetic' }
const library = catalogAt(snapshot, scope)

function settings(input, keys) {
  const invalid = () => { throw new TypeError('Invalid knowledge options') }
  if (!input || typeof input !== 'object' || types.isProxy(input) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input))) invalid()
  const options = {}
  for (const key of Reflect.ownKeys(input)) {
    const prop = Object.getOwnPropertyDescriptor(input, key)
    if (!keys.includes(key) || !prop.enumerable || !Object.hasOwn(prop, 'value') || prop.value === undefined) invalid()
    options[key] = prop.value
  }
  return options
}

function select(options, search = false) {
  const keys = ['asOf', 'scope', 'version']
  if (search) keys.push('query', 'domain', 'limit')
  const { asOf = snapshot, scope: target = scope, version, ...query } = settings(options, keys)
  const { contract, kind } = settings(target, ['contract', 'kind'])
  if (contract !== scope.contract || !['synthetic', 'deidentified'].includes(kind)) {
    throw new TypeError('Invalid knowledge scope')
  }
  const catalog = asOf === snapshot && kind === scope.kind && (version === undefined || version === library.version)
    ? library : catalogAt(asOf, { contract, kind }, version)
  return { catalog, query }
}

export function knowledgeCatalog(options) {
  return structuredClone(options === undefined ? library : select(options).catalog)
}

// The offline workbench embeds this same function. Keep it self-contained.
// Only the bundled cards are trusted. Query text is always a literal.
export function searchCards(cards, options = {}) {
  const domains = { process: '工艺', equipment: '设备', material: '原料', quality: '质量', compliance: '合规' }
  const invalid = () => { throw new TypeError('Invalid knowledge search options') }
  if (!options || typeof options !== 'object' || Array.isArray(options)) invalid()
  const proto = Object.getPrototypeOf(options)
  if (proto && Object.getPrototypeOf(proto) !== null) invalid()
  const values = { query: '', domain: '', limit: 10 }
  for (const key of Reflect.ownKeys(options)) {
    const prop = Object.getOwnPropertyDescriptor(options, key)
    if (!Object.hasOwn(values, key) || !prop.enumerable || !Object.hasOwn(prop, 'value')) invalid()
    values[key] = prop.value
  }
  const { query, domain, limit } = values
  if (typeof query !== 'string' || query.length > 120 ||
      typeof domain !== 'string' || (domain && !Object.hasOwn(domains, domain)) ||
      !Number.isInteger(limit) || limit < 1 || limit > 50) invalid()

  const terms = [...new Set(query.normalize('NFKC').trim().toLowerCase().split(/\s+/u).filter(Boolean))]
    .map(term => ({ term, check: /^([a-z.]+)\.[a-z]{1,4}\d{1,8}$/.exec(term)?.[1] }))
  const matches = []
  for (const card of cards) {
    if (card.state !== 'active' || card.sourceVerified !== true || card.trust !== 'synthetic_rule' ||
        card.synthetic !== true || card.authorized !== false || card.scope?.kind !== 'synthetic') continue
    if (domain && card.domain !== domain) continue
    const id = card.id.toLowerCase()
    const keys = [card.domain, domains[card.domain], ...card.keywords, ...card.checks,
      ...card.reasons, ...card.tables, ...card.originals].map(s => s.toLowerCase())
    const body = [card.summary, card.applies, ...card.steps, card.limits, card.pitfall, card.source].join(' ').toLowerCase()
    let score = 0
    for (const { term, check } of terms) {
      if (term === id) score += 100
      else if (keys.includes(term) || card.fields.some(k => k.toLowerCase() === term) ||
        (check !== 'compliance.scope' && card.checks.includes(check))) score += 10
      else if (card.title.toLowerCase().includes(term)) score += 5
      else if (id.includes(term) || keys.some(k => k.includes(term))) score += 3
      else if (body.includes(term)) score++
      else { score = -1; break }
    }
    if (score >= 0) matches.push({ card, score })
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, limit).map(m => m.card)
}

export function searchKnowledge(options = {}) {
  const { catalog, query } = select(options, true)
  return structuredClone(searchCards(catalog.cards, query))
}

// A reason may recur across checks. Only a complete, known pair is a citation.
// Do not fuzzy-match evidence text or use the case ID to choose an answer.
export function knowledgeFor(finding, options) {
  const catalog = options === undefined ? library : select(options).catalog
  if (!finding || typeof finding !== 'object' || types.isProxy(finding) || Array.isArray(finding)) return []
  if (Object.hasOwn(finding, 'synthetic') && Object.getOwnPropertyDescriptor(finding, 'synthetic').value !== true) return []
  if (Object.hasOwn(finding, 'authorized') && Object.getOwnPropertyDescriptor(finding, 'authorized').value !== false) return []
  const id = Object.getOwnPropertyDescriptor(finding, 'id')?.value
  const reason = Object.getOwnPropertyDescriptor(finding, 'reason')?.value
  if (typeof id !== 'string' || id.length > 40 || typeof reason !== 'string') return []
  const check = id === 'compliance.scope' ? id : /^([a-z.]+)\.[A-Z]{1,4}\d{1,8}$/.exec(id)?.[1]
  if (!check || (check === 'compliance.scope' && check !== id)) return []
  const domain = Object.getOwnPropertyDescriptor(finding, 'domain')
  if (domain && domain.value !== check.split('.')[0]) return []
  // Keep the general reference first. A follow-up requires the exact
  // reason/status pair from a complete finding, never a keyword inference.
  const status = Object.getOwnPropertyDescriptor(finding, 'status')?.value
  return structuredClone(catalog.cards.filter(c => c.checks.includes(check) && c.reasons.includes(reason) &&
    (!c.when || c.when[reason] === status)))
}
