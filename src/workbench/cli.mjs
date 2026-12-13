// SPDX-License-Identifier: Apache-2.0
import { writeFileSync } from 'node:fs'
import { buildPage } from './page.mjs'
import { createWorkbenchServer } from './server.mjs'
import { runLiveAssist } from '../core/assistant.mjs'

const live = process.argv[2] === '--assist'
const args = process.argv.slice(live ? 3 : 2)
if (live && !process.env.DEEPSEEK_API_KEY?.trim()) {
  console.error('启用在线辅助需配置 DEEPSEEK_API_KEY。常规工作台可离线运行。')
  process.exitCode = 2
} else if (!live && args[0] === '--export' && args.length === 2 && /\.html$/i.test(args[1])) {
  writeFileSync(args[1], buildPage(), { flag: 'wx' })
  console.log('已生成离线工作台', args[1])
} else if (!args.length || (args.length === 2 && args[0] === '--port' &&
  /^\d{1,5}$/.test(args[1]) && +args[1] > 0 && +args[1] <= 65535)) {
  const server = createWorkbenchServer(undefined, live ? runLiveAssist : undefined)
  if (live) console.log('已启用在线辅助。每次点击会发送一份公开虚构摘要，可能计费，本次启动最多 4 次。')
  server.listen(+(args[1] ?? 4196), '127.0.0.1', () => {
    console.log('TSI Chem · http://127.0.0.1:' + server.address().port + '/ · Ctrl+C 退出')
  })
} else {
  console.error('Usage: npm run workbench -- [--assist] [--port 4196] | --export FILE.html')
  process.exitCode = 2
}
