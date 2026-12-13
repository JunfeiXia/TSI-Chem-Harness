// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readDossierFile, appendRevision, readRevision, listRevisions, compareRevisions } from './index.mjs'
import { demoInput, revisionIds } from './dossier.mjs'
import { renderRevisionDiff } from './workbench/revision-report.mjs'

const json = value => JSON.stringify(value, null, 2) + '\n'
const store = (file, value) => writeFileSync(file, value, { flag: 'wx', mode: 0o600 })
function version(value) {
  if (!/^[1-9]\d{0,7}$/.test(value)) throw new Error('版本号应为正整数')
  return Number(value)
}
const input = report => ({ contract: 'tsi.intake/1', tables: report.tables })
const receipt = ({ report, ...summary }) => summary

function demo(out) {
  mkdirSync(out, { mode: 0o700 })
  const root = join(out, 'store')
  let parent = null
  for (const id of revisionIds) {
    const source = demoInput(id)
    store(join(out, id + '.json'), json(source))
    const { revision } = appendRevision(root, source, parent)
    parent = revision.hash
  }
  const list = listRevisions(root, 'E1')
  store(join(out, 'history.json'), json(list))
  for (const { version: to } of list.slice(1)) {
    const diff = compareRevisions(root, 'E1', to - 1, to)
    store(join(out, 'R' + (to - 1) + '-R' + to + '.html'), renderRevisionDiff(diff))
  }
  return list
}

function main([mode, ...args]) {
  const [first, second, third, fourth, output] = args
  if (mode === 'demo' && args.length === 1) return demo(first)
  if (mode === 'check' && args.length === 1) return readDossierFile(first)
  if (mode === 'normalize' && args.length === 2 && /\.json$/i.test(second)) {
    const report = readDossierFile(first)
    store(second, json(input(report)))
    return { dossierId: report.dossierId, digest: report.digest, authorized: false }
  }
  if (mode === 'save' && args.length === 3) {
    const { created, revision } = appendRevision(first, input(readDossierFile(second)), third === 'new' ? null : third)
    return { created, ...receipt(revision) }
  }
  if (mode === 'list' && args.length === 2) return listRevisions(first, second)
  if (mode === 'show' && [2, 3].includes(args.length)) return readRevision(first, second, third ? version(third) : undefined)
  if (mode === 'diff' && [4, 5].includes(args.length)) {
    const diff = compareRevisions(first, second, version(third), version(fourth))
    if (output === undefined) return diff
    if (!/\.html$/i.test(output)) throw new Error('差异报告须为独立 HTML 文件')
    store(output, renderRevisionDiff(diff))
    return { dossierId: second, before: diff.before.hash, after: diff.after.hash, authorized: false }
  }
  throw new Error('参数错误')
}

try {
  process.stdout.write(json(main(process.argv.slice(2))))
} catch (error) {
  const safe = /^[\u4e00-\u9fffA-Za-z0-9 %()·、，]{1,100}$/.test(error.message)
  console.error(safe ? error.message : '读取或写入失败，请检查文件、版本链和输出目录是否已存在')
  if (error.message === '参数错误') {
    console.error('dossier check FILE | normalize FILE OUT.json | save STORE FILE new|PARENT_HASH')
    console.error('dossier list STORE ID | show STORE ID [VERSION] | diff STORE ID FROM TO [OUT.html] | demo NEW_DIR')
  }
  process.exitCode = 2
}
