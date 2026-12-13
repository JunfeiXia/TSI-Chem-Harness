// SPDX-License-Identifier: Apache-2.0
import { closeSync, mkdirSync, openSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openTrial, submitTrial, trialReport } from './core/trial-store.mjs'
import { controlTrial } from './core/trial-score.mjs'
import { readCommandFile } from './core/intake-file.mjs'
import { renderTrialReport } from './workbench/trial-report.mjs'
import { trialPilot } from './trial.mjs'
import { runLiveAssist } from './core/assistant.mjs'

// Reserve the output first. Rerunning a command for the same file must
// never silently issue another group of paid requests.
async function preparePilot(file) {
  if (!process.env.DEEPSEEK_API_KEY?.trim()) throw new Error()
  const fd = openSync(file, 'wx', 0o600)
  try {
    const replies = []
    for (const id of trialPilot()) replies.push(await runLiveAssist(id))
    writeFileSync(fd, JSON.stringify(replies, null, 2) + '\n')
    const fallback = replies.filter(r => r.source === 'fallback').length
    if (fallback) process.exitCode = 1
    return { cases: replies.length, fallback }
  } finally { closeSync(fd) }
}

function report(dir, result) {
  if (dir) {
    mkdirSync(dir, { mode: 0o700 })
    const save = (name, data) => writeFileSync(join(dir, name), data, { flag: 'wx', mode: 0o600 })
    save('score.json', JSON.stringify(result, null, 2) + '\n')
    save('report.html', renderTrialReport(result))
  }
  const { rows, groups, ...summary } = result
  if (summary.engine.count !== summary.engine.total) process.exitCode = 1
  return summary
}

function run([cmd, root, extra, ...rest]) {
  if (rest.length || root?.startsWith('-') || root === '' || extra === '') throw new Error()
  if (cmd === 'demo' && !extra) return report(root, controlTrial())
  if (!root) throw new Error()
  if (cmd === 'assist' && extra === '--live') return preparePilot(root)
  if (cmd === 'init') {
    const options = { pilot: extra === '--pilot' }
    if (extra && extra !== '--pilot') {
      const briefs = readCommandFile(extra)
      if (!Array.isArray(briefs) || ![6, 54].includes(briefs.length)) throw new Error()
      Object.assign(options, { pilot: briefs.length === 6, briefs })
    }
    return openTrial(root, options)
  }
  if (cmd === 'submit' && extra) return submitTrial(root, extra)
  if (cmd === 'report' && extra) return report(extra, trialReport(root))
  throw new Error()
}

try {
  console.log(JSON.stringify(await run(process.argv.slice(2)), null, 2))
} catch {
  console.error('请核对试评批次、盲码、答卷和输出目录。拒绝重复交卷或覆盖材料。')
  console.error('npm run trial -- demo [NEW_DIR] | init NEW_DIR [--pilot | BRIEFS.json] | assist NEW_FILE --live | submit STORE ANSWER.json | report STORE NEW_DIR')
  process.exitCode = 2
}
