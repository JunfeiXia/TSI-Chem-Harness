// SPDX-License-Identifier: Apache-2.0
import { openSync, closeSync, writeFileSync } from 'node:fs'
import { strategyPlan, compareStrategies, runStrategyPilot } from './core/strategies.mjs'
import { completeChat } from './core/assistant.mjs'
import { readCommandFile } from './core/intake-file.mjs'
import focus from './providers/focus-snapshot.json' with { type:'json' }
import snapshot from './providers/strategy-snapshot.json' with { type:'json' }

async function main(args) {
  const suite = args[0] === '--focus' ? (args.shift(), 'focus') : 'pilot'
  if (!args.length) return strategyPlan(suite)
  if (args.length === 1 && args[0] === '--snapshot') return suite === 'focus' ? focus : snapshot
  const [mode, file] = args
  if (args.length !== 2 || !file || file.startsWith('-')) throw new Error()
  if (mode === '--replay') {
    const report = compareStrategies(readCommandFile(file))
    if (suite === 'focus' && report.suite !== suite) throw new Error()
    return report
  }
  if (mode !== '--live' || !process.env.DEEPSEEK_API_KEY?.trim()) throw new Error()
  const fd = openSync(file,'wx',0o600)
  try {
    const bundle = await runStrategyPilot(completeChat,suite)
    writeFileSync(fd,JSON.stringify(bundle,null,2)+'\n')
    return compareStrategies(bundle)
  } finally { closeSync(fd) }
}

try {
  console.log(JSON.stringify(await main(process.argv.slice(2)),null,2))
} catch {
  console.error('请检查回执、参数或在线配置。npm run strategies -- [--focus] [--snapshot | --replay FILE | --live NEW_FILE]')
  process.exitCode = 2
}
