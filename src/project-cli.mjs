// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readCommandFile } from './core/intake-file.mjs'
import { journal } from './core/revisions.mjs'
import {
  appendProject, checkProjectDestination, compareProjectSnapshots, listProjects, projectView, projectRequests, readProject
} from './core/projects.mjs'
import { projectExample } from './project.mjs'

const json = value => JSON.stringify(value, null, 2) + '\n'
function readProjectInput(path) {
  // All JSON numbers in tsi.project/1 are version numbers. Reject a
  // fractional token before a rounded value could select an integer version.
  return readCommandFile(path, (key, value, context) => {
    if (typeof value === 'number' && !/^[1-9]\d{0,7}$/.test(context.source)) throw new Error()
    return value
  })
}
function store(path, value) {
  if (!/\.json$/i.test(path)) throw new Error('请指定新的 JSON 文件')
  checkProjectDestination(path)
  writeFileSync(path, json(value), { flag: 'wx', mode: 0o600 })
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

function demo(dir) {
  checkProjectDestination(dir)
  mkdirSync(dir, { mode: 0o700 })
  const { records, view } = projectExample()
  const root = join(dir, 'store')
  let prior
  for (const snapshot of records) {
    const { projectId, revision, version, input } = snapshot
    if (revision.hash !== prior) {
      journal.publish(root, join(root, 'dossier-' + revision.dossierId), revision)
      prior = revision.hash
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
  if (mode === 'demo' && args.length === 1) return demo(root)
  if (mode === 'save' && args.length === 3) return save(root, readProjectInput(id), arg === 'new' ? null : arg)
  if (mode === 'state' && args.length === 4) {
    const { input } = readProject(root, id)
    return save(root, { ...input, project: { ...input.project, state: arg },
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
  }
  process.exitCode = 2
}
