// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { readCommandFile } from './core/intake-file.mjs'
import { flags } from './core/master-model.mjs'
import { compileMasterData, compareMasterData, resolveIdentity, traceMasterData, verifyMasterData } from './master-data.mjs'
import { masterExample } from './master-example.mjs'
import { renderMasterReport } from './workbench/master-report.mjs'

function read(file, mib = 64) {
  return readCommandFile(file, (key, value, context) => {
    if (typeof value === 'number' && (!Number.isSafeInteger(value) || String(value) !== context.source)) throw new Error()
    return value
  }, mib * 1024 * 1024)
}

function receipt({ contract, digest, inputDigest, counts, asOf, status }) {
  return { contract, ...flags, digest, inputDigest, counts, asOf, status }
}

async function exportFiles(dir, files) {
  const { checkProjectDestination } = await import('./core/projects.mjs')
  checkProjectDestination(dir)
  if (resolve(dir).split(sep).some(p => /^(?:inspection-audit|(?:project|dossier|changes)-[A-Z]{1,4}[0-9]{1,8})$/i.test(p))) {
    throw new Error()
  }
  const data = Object.entries(files).map(([file, value]) => {
    const html = file.endsWith('.html')
    const text = html ? renderMasterReport(value) : JSON.stringify(value) + '\n'
    if (!html && Buffer.byteLength(text) > 128 * 1024 * 1024) throw new Error()
    return [file, text]
  })
  mkdirSync(dir, { mode: 0o700 })
  for (const [name, text] of data) writeFileSync(join(dir, name), text, { flag: 'wx', mode: 0o600 })
}

// This cross-check only tests ID consistency with an existing, replayed
// project. It does not call an external provider or change a P5 decision.
async function pilotLink(report, store, id, version, ref) {
  if (!/^[1-9][0-9]{0,7}$/.test(version)) throw new Error()
  const { readProject } = await import('./core/projects.mjs')
  const { inspectionScope } = await import('./inspection.mjs')
  const s = inspectionScope(readProject(store, id, Number(version)), ref)
  const key = (kind, code) => [s.tenant, kind, code].join('/')
  const project = key('project', id), site = key('site', s.site), line = key('line', s.line)
  const equipment = key('equipment', s.asset), inspection = key('inspection', ref)
  const entities = new Map(report.entities.map(e => [e.key, e]))
  const checks = [[project, site], [project, equipment], [project, inspection],
    [inspection, equipment], [equipment, line], [line, site]].map(([from, to]) => {
    const linked = entities.get(from)?.links.includes(to) ?? false
    const ready = linked && entities.get(from).status === 'READY' && entities.get(to).status === 'READY'
    return { from, to, linked, ready }
  })
  return { contract: 'tsi.master-pilot-link/1', ...flags, projectHash: s.projectHash,
    reportDigest: report.digest, asOf: report.asOf, checks,
    status: checks.every(c => c.ready) ? 'READY' : 'NEEDS_REVIEW' }
}

async function main([command, ...args]) {
  const [file, target, ...rest] = args
  if (command === 'demo' && args.length === 1) {
    const { input, grouped, changed } = masterExample()
    const report = compileMasterData(input), review = compileMasterData(changed)
    const diff = compareMasterData(report, review)
    verifyMasterData(grouped, report, report.digest)
    await exportFiles(file, { 'input.json': input, 'grouped.json': grouped, 'report.json': report,
      'changed.json': changed, 'review.json': review, 'diff.json': diff, 'report.html': review })
    return { ...flags, before: receipt(report), after: receipt(review), diff }
  }
  if (command === 'verify' && [2, 3].includes(args.length)) return verifyMasterData(read(file), read(target, 128), rest[0])
  const arity = { compile: 2, trace: 2, resolve: 6, compare: 2, 'check-pilot': 5 }
  if (arity[command] !== args.length) throw new Error()
  const report = compileMasterData(read(file))
  if (command === 'compile') {
    await exportFiles(target, { 'report.json': report, 'report.html': report })
    return receipt(report)
  }
  if (command === 'trace') return traceMasterData(report, target)
  if (command === 'compare') return compareMasterData(report, compileMasterData(read(target)))
  if (command === 'check-pilot') return pilotLink(report, target, ...rest)
  const [kind, system, space, code] = rest
  return resolveIdentity(report, { tenant: target, kind, system, space, code })
}

try {
  console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2))
} catch {
  console.error('主数据命令失败。请检查输入结构、摘要和输出目录。')
  console.error('master demo NEW_DIR | compile INPUT NEW_DIR | verify INPUT REPORT [EXPECTED_DIGEST]')
  console.error('master resolve INPUT TENANT KIND SYSTEM SPACE CODE | trace INPUT TENANT/KIND/ID')
  console.error('master compare BEFORE_INPUT AFTER_INPUT | check-pilot INPUT STORE ID VERSION REF')
  process.exitCode = 2
}
