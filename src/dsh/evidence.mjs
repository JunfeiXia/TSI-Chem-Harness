// SPDX-License-Identifier: Apache-2.0
import { types } from 'node:util'
import { challengeIds } from '../batch.mjs'
import { trialIds } from '../trial.mjs'
import { knowledgeCatalog, searchKnowledge } from '../core/knowledge.mjs'
import { rankEvidence } from '../core/ranking.mjs'

const shape = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const string = { type: 'string' }
const list = { type: 'array', items: string }
const flags = { authorized: { type: 'boolean', const: false }, synthetic: { type: 'boolean', const: true } }
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
const domains = ['process', 'equipment', 'material', 'quality', 'compliance']

function parameters(input, names) {
  const fail = () => { throw new TypeError('Invalid public evidence query') }
  if (!input || typeof input !== 'object' || types.isProxy(input) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input)) || Reflect.ownKeys(input).length !== names.length) fail()
  return names.map(k => {
    const field = Object.getOwnPropertyDescriptor(input, k)
    if (!field?.enumerable || typeof field.value !== 'string') fail()
    return field.value
  })
}

export function registerEvidence(ctx) {
  const cases = [...challengeIds(), ...trialIds()]
  const caseId = { type: 'string', enum: cases }
  ctx.tools.register({
    name: 'tsi_chem_rank_evidence',
    description: 'Rank the first five evidence records for a public synthetic K or T change. Use the card IDs with tsi_chem_search_knowledge. No network, file access or approval.',
    parameters: shape({ caseId }),
    output: { render, schema: shape({ ...flags, caseId, status: string, blocks: list, unresolved: list,
      digest: string, knowledgeDigest: string, top: { type: 'array', items: shape({
        ref: string, table: string, kind: string, score: { type: 'integer' }, linkScore: { type: 'integer' },
        domain: string, diversityPenalty: { type: 'integer' }, reasons: list, direct: list, cards: list,
        focusScore: { type: 'integer' }, anchors: list
      }) } }) },
    async execute(input, exec) {
      exec.signal.throwIfAborted()
      const [id] = parameters(input, ['caseId'])
      const { status, blocks, unresolved, ranked, digest, knowledgeDigest } = rankEvidence(id)
      return { synthetic: true, authorized: false, caseId: id, status, blocks, unresolved, digest, knowledgeDigest,
        top: ranked.slice(0, 5).map(({ checks, ...item }) => item) }
    }
  })
  ctx.tools.register({
    name: 'tsi_chem_search_knowledge',
    description: 'Look up project review guidance by card ID or short keyword, restricted to five local domains. Use all to search across domains. All content is fictional exercise guidance, not regulatory advice.',
    parameters: shape({ domain: { type: 'string', enum: ['all', ...domains] }, query: string }),
    output: { render, schema: shape({ ...flags, version: string, knowledgeDigest: string, asOf: string, trust: string,
      matches: { type: 'array', items: shape({ id: string, domain: string, title: string, summary: string,
        version: string, validFrom: string, validUntil: string, sourceDigest: string, fields: list,
        steps: list, limits: string, source: string, tables: list }) } }) },
    async execute(input, exec) {
      exec.signal.throwIfAborted()
      const [domain, query] = parameters(input, ['domain', 'query'])
      if (domain !== 'all' && !domains.includes(domain)) throw new TypeError('Unknown knowledge domain')
      const matches = searchKnowledge({ query, domain: domain === 'all' ? '' : domain, limit: 5 })
      const { version, digest, asOf, trust } = knowledgeCatalog()
      return { synthetic: true, authorized: false, version, knowledgeDigest: digest, asOf, trust,
        matches: matches.map(({ id, domain, title, summary, steps, limits, source, tables,
          version, validFrom, validUntil, sourceDigest, fields }) =>
          ({ id, domain, title, summary, steps, limits, source, tables,
            version, validFrom, validUntil, sourceDigest, fields })) }
    }
  })
}
