// SPDX-License-Identifier: Apache-2.0
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'

// Keep the historical field and scripted trial suites available via npm test.
// The automated release lane neither issues forms nor scores participants.
const separate = new Set(['trial-cli', 'trial-form', 'trial-store', 'trial-score'].map(n => n + '.test.mjs'))
const files = readdirSync('test').filter(name => name.endsWith('.test.mjs') && !separate.has(name))
if (!files.includes('acceptance.test.mjs')) throw new Error('Missing P5 acceptance tests')
console.log('Automated release suites:', files.length, '| Separate trial suites:', [...separate].join(', '))
const result = spawnSync(process.execPath, ['--test', ...files.map(f => 'test/' + f)], { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
