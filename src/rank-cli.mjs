// SPDX-License-Identifier: Apache-2.0
import { assistedRanking } from './core/assisted-ranking.mjs'
import { runLiveAssist, validateAssist } from './core/assistant.mjs'
import { readCommandFile } from './core/intake-file.mjs'

try {
  const [caseId, flag, file, ...extra] = process.argv.slice(2)
  if (extra.length || !caseId) throw new Error()
  let brief
  if (flag === '--live' && file === undefined) brief = await runLiveAssist(caseId)
  else if (flag === '--replay' && file) {
    const receipts = readCommandFile(file)
    const list = Array.isArray(receipts) ? receipts : [receipts]
    if (!list.length || list.length > 126) throw new Error()
    const selected = list.map(validateAssist).filter(x => x.caseId === caseId)
    if (selected.length !== 1) throw new Error()
    brief = selected[0]
  } else if (flag !== undefined) throw new Error()
  const result = assistedRanking(caseId, brief)
  console.log(JSON.stringify(result, null, 2))
  if (result.source === 'fallback') process.exitCode = 1
} catch {
  console.error('请检查公开案例编号或辅助回执。npm run rank -- K055 [--live | --replay FILE]')
  process.exitCode = 2
}
