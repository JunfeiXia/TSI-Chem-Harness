// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { challengeCases } from './providers/challenge.mjs'
import { batchData } from './workbench/batch-data.mjs'
import { initialScorecard } from './core/scorecard.mjs'

const format = value => JSON.stringify(value, null, 2) + '\n'
function main(args) {
  if (args.length > 1 || (args.length && (!args[0].trim() || args[0].startsWith('-')))) {
    throw new Error('Usage: npm run batch -- [NEW_DIR]')
  }
  const { card, desk, cases } = batchData()
  const { rows, ...summary } = card
  if (args.length) {
    const dir = args[0]
    mkdirSync(dir, { mode: 0o700 })
    const output = (file, data) => writeFileSync(join(dir, file),
      typeof data === 'string' ? data : format(data), { flag: 'wx', mode: 0o600 })
    const predictions = rows.map(r => r.actual)
    output('cases.json', challengeCases())
    output('predictions.json', predictions)
    output('initial.json', initialScorecard(predictions))
    output('scorecard.json', card)
    output('differences.json', rows.filter(r => !r.exact))
    output('briefs.json', Object.values(cases).map(c => c.brief))
    output('desk.html', desk)
  }
  process.stdout.write(format(summary))
  if (summary.status !== 'PASS') process.exitCode = 1
}
try {
  main(process.argv.slice(2))
} catch {
  console.error('请检查案例契约和输出位置。用法 npm run batch -- [全新目录]')
  process.exitCode = 2
}
