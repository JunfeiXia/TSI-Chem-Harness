// SPDX-License-Identifier: Apache-2.0
import { createHarness, scenarios } from './index.mjs'
const [scenario = 'baseline', ...extra] = process.argv.slice(2)
if (extra.length || !scenarios.includes(scenario)) {
  console.error('Usage: node src/cli.mjs [' + scenarios.join('|') + ']')
  process.exitCode = 2
} else {
  console.log(JSON.stringify(createHarness().demo(scenario), null, 2))
}
