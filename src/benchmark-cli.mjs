// SPDX-License-Identifier: Apache-2.0
import { autoBenchmark } from './core/auto-benchmark.mjs'
import { readCommandFile } from './core/intake-file.mjs'

try {
  const args = process.argv.slice(2)
  let receipts
  if (args.length) {
    if (args.length !== 2 || args[0] !== '--replay') throw new Error()
    receipts = readCommandFile(args[1])
    if (!Array.isArray(receipts) || !receipts.length) throw new Error()
  }
  const report = autoBenchmark(receipts)
  console.log(JSON.stringify(report, null, 2))
  if (report.total.exact !== report.total.cases || report.total.deltaRecallAt3 < 0) process.exitCode = 1
} catch {
  console.error('请检查公开 T 系列模型回执数组。npm run benchmark -- [--replay FILE]')
  process.exitCode = 2
}
