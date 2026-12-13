// SPDX-License-Identifier: Apache-2.0
import { searchKnowledge, knowledgeCatalog } from './core/knowledge.mjs'

try {
  const [query = '', domain = '', flag, date, ...extra] = process.argv.slice(2)
  if (extra.length || (flag !== undefined && (flag !== '--as-of' || !date))) throw new Error()
  const options = date ? { asOf: date } : {}
  const { cards, ...meta } = knowledgeCatalog(options)
  const matches = searchKnowledge({ ...options, query, domain, limit: 50 })
  console.log(JSON.stringify({ ...meta, total: cards.length, matches }, null, 2))
} catch {
  console.error('npm run knowledge -- [关键词] [process|equipment|material|quality|compliance] [--as-of YYYY-MM-DD]')
  process.exitCode = 2
}
