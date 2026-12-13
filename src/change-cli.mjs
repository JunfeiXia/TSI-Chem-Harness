// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { appendRevision } from './core/revisions.mjs'
import { readCommandFile } from './core/intake-file.mjs'
import { changePacket, readChange, submitChange } from './core/change-store.mjs'
import { reviewRoles } from './core/review-scope.mjs'
import { demoInput } from './dossier.mjs'
import { demoTeam, exerciseChanges } from './change.mjs'
import { renderBallot } from './workbench/ballot.mjs'

const json = value => JSON.stringify(value, null, 2) + '\n'
const write = (file, text) => writeFileSync(file, text, { flag: 'wx', mode: 0o600 })
const directory = path => mkdirSync(path, { mode: 0o700 })
const summary = r => ({ id: r.id, binding: r.binding, head: r.head, stage: r.stage,
  stale: r.stale, canClose: r.canClose, independent: r.independent,
  retained: r.retained, recheck: r.recheck, authorized: false })

async function form(store, id, role, out) {
  if (!/\.html$/i.test(out)) throw new Error('评审表请使用 HTML 后缀')
  const packet = changePacket(store, id, role)
  const html = reviewRoles.includes(role)
    ? (await import('./workbench/opinion.mjs')).renderOpinion(packet)
    : renderBallot(packet)
  write(out, html)
  return { created: true, authorized: false }
}

function saver(store) {
  let parent = null
  return id => {
    const { revision } = appendRevision(store, demoInput(id), parent)
    parent = revision.hash
    return parent
  }
}

async function demo(root) {
  directory(root)
  const simulation = join(root, 'simulation')
  const trial = join(root, 'trial')
  directory(simulation)
  directory(trial)
  const archive = join(simulation, 'store')
  let head = null
  const scenarios = {}
  exerciseChanges({
    save: saver(archive),
    send(command) {
      const result = submitChange(archive, 'E1', head, command)
      head = result.head
      return result
    },
    sheet: seat => changePacket(archive, 'E1', seat),
    capture(name, value) {
      scenarios[name] = summary(value)
      write(join(simulation, name + '.json'), json({ ...value, scenario: name, mode: 'scripted' }))
    }
  })

  // A separate run for manual testing. No scripted votes or opinions
  // enter the coordinator's clean trial, and each sheet stands alone.
  const store = join(trial, 'store')
  const save = saver(store)
  const from = save('R1')
  save('R2')
  const to = save('R3')
  const request = { type: 'open', id: 'M3', from, to, reason: 'SUPPLIER', requestRef: 'REQ3', team: demoTeam }
  const initial = submitChange(store, 'E1', null, request)
  write(join(trial, 'request.json'), json(request))
  write(join(trial, 'initial.json'), json(initial))
  for (const role of [...reviewRoles, 'A', 'B']) await form(store, 'E1', role, join(trial, role + '.html'))
  return { mode: 'scripted', synthetic: true, authorized: false, scenarios, trial: summary(initial) }
}

async function main([mode, ...args]) {
  const [store, id, key, file] = args
  if (mode === 'demo' && args.length === 1) return demo(store)
  if (mode === 'status' && args.length === 2) return readChange(store, id)
  if (mode === 'desk' && args.length >= 3 && /\.html$/i.test(id)) {
    const { buildDesk } = await import('./core/desk.mjs')
    const { renderDesk } = await import('./workbench/desk.mjs')
    const desk = buildDesk(store, args.slice(2))
    write(id, renderDesk(desk))
    return { ...desk.summary, authorized: false }
  }
  if (mode === 'report' && args.length === 3 && /\.html$/i.test(key)) {
    const { renderChangeReport } = await import('./workbench/change-report.mjs')
    const result = readChange(store, id)
    write(key, renderChangeReport(result))
    return summary(result)
  }
  if (mode === 'form' && args.length === 4) return form(store, id, key, file)
  if (mode === 'submit' && args.length === 4) {
    const data = readCommandFile(file)
    const command = Object.hasOwn(data, 'code') ? { type: 'vote', answer: data } : data
    return summary(submitChange(store, id, key === 'new' ? null : key, command))
  }
  throw new Error('参数错误')
}

try {
  process.stdout.write(json(await main(process.argv.slice(2))))
} catch (error) {
  const safe = /^[\u4e00-\u9fffA-Za-z0-9 %()·、，。]{1,100}$/.test(error.message) && /[\u4e00-\u9fff]/.test(error.message)
  console.error(safe ? error.message : '未完成操作，请检查文件、权限、版本链和输出是否已存在')
  if (error.message === '参数错误') {
    console.error('change demo NEW_DIR | status STORE ID | form STORE ID ROLE OUT.html')
    console.error('change report STORE ID OUT.html')
    console.error('change desk STORE OUT.html ID [ID ...]')
    console.error('change submit STORE ID new|HEAD COMMAND.json')
  }
  process.exitCode = 2
}
