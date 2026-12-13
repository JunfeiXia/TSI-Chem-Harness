// SPDX-License-Identifier: Apache-2.0
import { searchKnowledge, knowledgeCatalog } from './core/knowledge.mjs'

try {
  const [query = '', domain = '', ...extra] = process.argv.slice(2)
  if (extra.length) throw new Error()
  const { cards, ...meta } = knowledgeCatalog()
  console.log(JSON.stringify({ ...meta, total: cards.length, matches: searchKnowledge({ query, domain, limit: 50 }) }, null, 2))
} catch {
  console.error('npm run knowledge -- [关键词] [process|equipment|material|quality|compliance]')
  process.exitCode = 2
}
