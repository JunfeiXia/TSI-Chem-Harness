// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readCommandFile } from './core/intake-file.mjs'
import { journal } from './core/revisions.mjs'
import {
  appendProject, checkProjectDestination, compareProjectSnapshots, listProjects, projectView, projectRequests,
  readProject, readLabHandoff, readPilotReview, comparePilotReviews, projectReports, auditProjectStore
} from './core/projects.mjs'
import { projectExample } from './project.mjs'
import { labCaseIds, labDemo, labExample, reviewLab } from './lab.mjs'
import { renderLabReport } from './workbench/lab-report.mjs'
import { pilotDemo, pilotExample, pilotScopeKey } from './pilot.mjs'
import { impactDemo, impactExample } from './impact.mjs'
import { buildTransferPackage, verifyTransferFile } from './core/transfer-package.mjs'
import { renderPilotReport } from './workbench/pilot-report.mjs'

const json = value => JSON.stringify(value, null, 2) + '\n'
function readProjectInput(path) {
  // Versions, time slots and capacities are positive integer tokens.
  return readCommandFile(path, (key, value, context) => {
    if (typeof value === 'number' && !/^[1-9]\d{0,7}$/.test(context.source)) throw new Error()
    return value
  })
}
const reportLimit = 4 * 1024 * 1024
function reportData(value) {
  const pretty = json(value)
  return Buffer.byteLength(pretty) > reportLimit ? JSON.stringify(value) : pretty
}
function store(path, value) {
  if (!/\.json$/i.test(path)) throw new Error('请指定新的 JSON 文件')
  checkProjectDestination(path)
  writeFileSync(path, reportData(value), { flag: 'wx', mode: 0o600 })
}
function handoff(report, output) {
  if (output === undefined) return report
  if (/\.html$/i.test(output)) {
    checkProjectDestination(output)
    writeFileSync(output, renderLabReport(report), { flag: 'wx', mode: 0o600 })
  } else store(output, report)
  const { projectId, request, digest, snapshot, comparison, handoff, authorized, humanEvaluation, simulatedReview } = report
  return { projectId, requestId: request.id, snapshot, digest, comparison, handoff, authorized, humanEvaluation, simulatedReview }
}
function review(report, output) {
  if (output === undefined) return report
  if (/\.html$/i.test(output)) {
    checkProjectDestination(output)
    writeFileSync(output, renderPilotReport(report), { flag: 'wx', mode: 0o600 })
  } else store(output, report)
  const { projectId, request, digest, snapshot, status, domains, authorized, humanEvaluation, simulatedReview } = report
  return { projectId, requestId: request.id, snapshot, digest, status, domains, authorized, humanEvaluation, simulatedReview }
}
function version(raw) {
  if (!/^[1-9]\d{0,7}$/.test(raw)) throw new Error('版本必须为正整数')
  return Number(raw)
}
function receipt({ projectId, version, hash, parent, digest, gaps, input, authorized, humanEvaluation, simulatedReview }) {
  return { projectId, state: input.project.state, version, hash, parent, digest, request: input.request?.id ?? null,
    gaps, authorized, humanEvaluation, simulatedReview }
}
function save(root, input, parent) {
  const { created, snapshot } = appendProject(root, input, parent)
  return { created, ...receipt(snapshot) }
}

function impact(report, output) {
  if (output === undefined) return report
  store(output, report)
  const { projectId, before, after, directSteps, downstreamSteps, gaps, evidence, digest,
    authorized, humanEvaluation, simulatedReview } = report
  return { projectId, from: before.version, to: after.version, directSteps, downstreamSteps,
    gaps, evidence, digest, authorized, humanEvaluation, simulatedReview }
}
function reports(root, id, from, to, output) {
  checkProjectDestination(output)
  if (version(to) > 1000) throw new Error('项目视图最多支持1000版')
  const group = projectReports(root, id, version(from), version(to))
  const files = Object.entries(group).map(([key, report]) => {
    const data = reportData(report)
    if (Buffer.byteLength(data) > reportLimit) throw new Error('单份报告超出工作台大小限制')
    return [key + '.json', data]
  })
  mkdirSync(output, { mode: 0o700 })
  for (const [name, data] of files) {
    writeFileSync(join(output, name), data, { flag: 'wx', mode: 0o600 })
  }
  const { projectId, before, after, digest, authorized, humanEvaluation, simulatedReview } = group.impact
  return { projectId, from: before.version, to: after.version, lab: group.lab.snapshot.version, digest,
    files: files.map(([name]) => name), authorized, humanEvaluation, simulatedReview }
}

function bundle(root, id, from, to, output) {
  if (!/\.json$/i.test(output)) throw new Error('请指定新的 JSON 文件')
  checkProjectDestination(output)
  const pack = buildTransferPackage(root, id, version(from), version(to))
  writeFileSync(output, journal.encode(pack), { flag: 'wx', mode: 0o600 })
  const { projectId, digest, authorized, humanEvaluation, simulatedReview } = pack
  return { projectId, from: pack.from, to: pack.to, digest, versions: pack.history.length,
    transitions: pack.timeline.length, authorized, humanEvaluation, simulatedReview }
}

function demo(dir, kind = 'project') {
  checkProjectDestination(dir)
  mkdirSync(dir, { mode: 0o700 })
  const { records, view } = ({ project: projectExample, pilot: pilotExample, impact: impactExample })[kind]()
  const root = join(dir, 'store')
  let prior
  for (const snapshot of records) {
    const { projectId, revision, version, input } = snapshot
    if (revision && revision.hash !== prior) {
      journal.publish(root, join(root, 'dossier-' + revision.dossierId), revision)
      prior = revision.hash
      if (kind !== 'project') store(join(dir, 'E1-v' + revision.version + '.json'),
        { contract: 'tsi.intake/1', tables: revision.report.tables })
    }
    journal.publish(root, join(root, 'project-' + projectId), snapshot)
    store(join(dir, 'V' + version + '.json'), input)
  }
  const timeline = projectView(root, view.projectId)
  store(join(dir, 'view.json'), timeline)
  return records.map(receipt)
}

function main([mode, ...args]) {
  const [root, id, arg, last] = args
  if (mode === 'impact-demo' && args.length === 1) return demo(root, 'impact')
  if (mode === 'impact-case' && [1, 2].includes(args.length)) return impact(impactDemo(root), id)
  if (mode === 'impact' && [4, 5].includes(args.length)) {
    return impact(comparePilotReviews(root, id, version(arg), version(last)), args[4])
  }
  if (mode === 'audit' && args.length === 2) return auditProjectStore(root, id)
  if (mode === 'reports' && args.length === 5) return reports(...args)
  if (mode === 'bundle' && args.length === 5) return bundle(...args)
  if (mode === 'verify-bundle' && [1, 2].includes(args.length)) return verifyTransferFile(root, id)
  if (mode === 'pilot-demo' && args.length === 1) return demo(root, 'pilot')
  if (mode === 'pilot' && [1, 2].includes(args.length)) return review(pilotDemo(root), id)
  if (mode === 'pilot-scope' && args.length === 1) {
    return { scope: pilotScopeKey(readProjectInput(root)), authorized: false, humanEvaluation: null, simulatedReview: null }
  }
  if (mode === 'review' && [3, 4].includes(args.length)) {
    return review(readPilotReview(root, id, version(arg)), last)
  }
  if (mode === 'demo' && args.length === 1) return demo(root)
  if (mode === 'lab' && [1, 2].includes(args.length)) {
    return handoff(labCaseIds.includes(root) ? labDemo(root) : reviewLab(readProjectInput(root)), id)
  }
  if (mode === 'lab-template' && args.length === 2) {
    const input = labExample(root)
    store(id, input)
    return { caseId: root, projectId: input.project.id, authorized: false, humanEvaluation: null, simulatedReview: null }
  }
  if (mode === 'handoff' && [3, 4].includes(args.length)) {
    return handoff(readLabHandoff(root, id, version(arg)), last)
  }
  if (mode === 'save' && args.length === 3) return save(root, readProjectInput(id), arg === 'new' ? null : arg)
  if (mode === 'state' && args.length === 4) {
    const { input } = readProject(root, id)
    return save(root, { contract: 'tsi.project/1', synthetic: true, project: { ...input.project, state: arg },
      request: null, activities: [], sources: [] }, last)
  }
  if (mode === 'list' && args.length === 1) {
    return listProjects(root).map(({ project, version, hash, recordedAt, authorized, humanEvaluation, simulatedReview }) =>
      ({ project, version, hash, recordedAt, authorized, humanEvaluation, simulatedReview }))
  }
  if (mode === 'requests' && args.length === 2) return projectRequests(root, id)
  if (mode === 'show' && [2, 3].includes(args.length)) return readProject(root, id, arg === undefined ? undefined : version(arg))
  if (mode === 'diff' && args.length === 4) return compareProjectSnapshots(root, id, version(arg), version(last))
  if (mode === 'view' && [2, 3].includes(args.length)) {
    const result = projectView(root, id)
    if (arg === undefined) return result
    store(arg, result)
    return { projectId: id, versions: result.snapshots.length, hash: result.snapshots.at(-1).hash,
      authorized: false, humanEvaluation: null, simulatedReview: null }
  }
  if (mode === 'draft' && [3, 4].includes(args.length)) {
    const snapshot = readProject(root, id, last === undefined ? undefined : version(last))
    store(arg, snapshot.input)
    return receipt(snapshot)
  }
  throw new Error('参数错误')
}

try {
  process.stdout.write(json(main(process.argv.slice(2))))
} catch (error) {
  const safe = /^[\u4e00-\u9fffA-Za-z0-9 %()·、，]{1,100}$/.test(error.message)
  console.error(safe ? error.message : '读写失败，请检查文件、快照链和输出位置是否已存在')
  if (error.message === '参数错误') {
    console.error('project demo NEW_DIR | list STORE | save STORE INPUT.json new|PARENT_HASH')
    console.error('project requests STORE ID | show STORE ID [VERSION] | diff STORE ID FROM TO | view STORE ID [OUT.json]')
    console.error('project draft STORE ID OUT.json [VERSION] | state STORE ID active|paused|archived PARENT_HASH')
    console.error('project lab LAB1|FILE [OUT.json|OUT.html] | lab-template LAB1|LAB2|LAB3 OUT.json')
    console.error('project handoff STORE ID VERSION [OUT.json|OUT.html]')
    console.error('project pilot-demo NEW_DIR | pilot PIL1|PIL2|PIL3 [OUT.json|OUT.html] | pilot-scope INPUT.json')
    console.error('project review STORE ID VERSION [OUT.json|OUT.html]')
    console.error('project impact-demo NEW_DIR | impact-case IMP1 [OUT.json] | impact STORE ID FROM TO [OUT.json]')
    console.error('project bundle STORE ID FROM TO OUT.json | verify-bundle PACKAGE.json [EXPECTED_DIGEST]')
    console.error('project audit STORE ID | reports STORE ID FROM TO NEW_DIR')
  }
  process.exitCode = 2
}
