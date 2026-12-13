// SPDX-License-Identifier: Apache-2.0
import { assistChange, runLiveAssist } from './core/assistant.mjs'

const args = process.argv.slice(2)
if ((args.length !== 1 && !(args.length === 2 && args[1] === '--live')) || !/^[KT][0-9]{3}$/.test(args[0])) {
  console.error('Usage: node src/assist-cli.mjs K001 [--live]')
  process.exitCode = 2
} else {
  try {
    const report = args.length === 1 ? assistChange(args[0]) : await runLiveAssist(args[0])
    console.log(JSON.stringify(report))
    if (report.source === 'fallback') process.exitCode = 1
  } catch {
    console.error('Unable to review this public exercise.')
    process.exitCode = 2
  }
}
