// SPDX-License-Identifier: Apache-2.0
import {
  linkSync, lstatSync, mkdirSync, readdirSync, unlinkSync, writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { createHmac, randomBytes } from 'node:crypto'
import { readCommandFile } from './core/intake-file.mjs'
import { createPlan, ensure, issue, validateAnswer } from './core/trial-design.mjs'
import { evaluateTrial } from './core/trial-score.mjs'
import { renderTrialForm } from './workbench/trial-form.mjs'

const directory = path => mkdirSync(path, { mode: 0o700 })
const write = (path, data) => writeFileSync(path, typeof data === 'string' ? data :
  JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })

export function openTrial(root, options) {
  const plan = createPlan(options)
  ensure(plan.mode === 'field')
  const slots = issue(plan)
  directory(root)
  directory(join(root, 'returns'))
  directory(join(root, 'forms'))
  write(join(root, 'private.json'), plan)
  for (const { reviewer, index, packet } of slots) {
    const folder = join(root, 'forms', reviewer)
    if (index === 1) directory(folder)
    write(join(folder, String(index).padStart(2, '0') + '.html'), renderTrialForm(packet))
  }
  return { binding: plan.binding, reviewers: 4, cases: plan.ids.length, forms: slots.length,
    assistance: plan.briefs[0].mode }
}

function state(root) {
  const folder = join(root, 'returns')
  ensure(lstatSync(root).isDirectory() && lstatSync(folder).isDirectory())
  const plan = readCommandFile(join(root, 'private.json'))
  ensure(plan.mode === 'field')
  return { plan, folder }
}

// Detect modifications after local receipt. The coordinator controls the
// key, so this does not authenticate the submitter or replace a signature.
function seal(plan, vote) {
  return createHmac('sha256', Buffer.from(plan.secret, 'hex'))
    .update(JSON.stringify(['tsi.trial-receipt/1', plan.binding, vote])).digest('hex')
}

export function submitTrial(root, file) {
  const { plan, folder } = state(root)
  const vote = validateAnswer(issue(plan), readCommandFile(file))
  // A hard link publishes one complete ballot exclusively, including when
  // two operators attempt to receive the same return at the same time.
  const tmp = join(root, '.' + randomBytes(16).toString('hex'))
  write(tmp, { ...vote, seal: seal(plan, vote) })
  try { linkSync(tmp, join(folder, vote.code + '.json')) }
  finally { unlinkSync(tmp) }
  return { binding: plan.binding, accepted: 1 }
}

export function trialReport(root) {
  const { plan, folder } = state(root)
  const votes = readdirSync(folder).map(name => {
    ensure(/^[0-9a-f]{64}\.json$/.test(name))
    const { seal: stamp, ...vote } = readCommandFile(join(folder, name))
    ensure(vote.code + '.json' === name && stamp === seal(plan, vote))
    return vote
  })
  return evaluateTrial(plan, votes)
}
