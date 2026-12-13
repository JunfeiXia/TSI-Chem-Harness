// SPDX-License-Identifier: Apache-2.0
import { searchKnowledge, knowledgeCatalog } from './core/knowledge.mjs'

try {
  const [query = '', domain = '', ...args] = process.argv.slice(2)
  const options = {}
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index] === '--as-of' ? 'asOf' : args[index] === '--version' ? 'version' : null
    if (!key || Object.hasOwn(options,key) || !args[index+1]) throw new Error()
    options[key] = args[index+1]
  }
  const { cards, ...meta } = knowledgeCatalog(options)
  const matches = searchKnowledge({ ...options, query, domain, limit: 50 })
  console.log(JSON.stringify({ ...meta, total: cards.length, matches }, null, 2))
} catch {
  console.error('npm run knowledge -- [关键词] [process|equipment|material|quality|compliance] [--as-of YYYY-MM-DD] [--version VERSION]')
  process.exitCode = 2
}
