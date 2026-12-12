// SPDX-License-Identifier: Apache-2.0
import { writeFileSync } from 'node:fs'
import { buildPage } from './page.mjs'
import { createWorkbenchServer } from './server.mjs'

const args = process.argv.slice(2)
if (args[0] === '--export' && args.length === 2 && /\.html$/i.test(args[1])) {
  writeFileSync(args[1], buildPage(), { flag: 'wx' })
  console.log('已生成离线工作台', args[1])
} else if (!args.length || (args.length === 2 && args[0] === '--port' &&
  /^\d{1,5}$/.test(args[1]) && +args[1] > 0 && +args[1] <= 65535)) {
  const server = createWorkbenchServer()
  server.listen(+(args[1] ?? 4196), '127.0.0.1', () => {
    console.log('TSI Chem · http://127.0.0.1:' + server.address().port + '/ · Ctrl+C 退出')
  })
} else {
  console.error('Usage: npm run workbench -- [--port 4196 | --export FILE.html]')
  process.exitCode = 2
}
