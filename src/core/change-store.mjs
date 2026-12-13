// SPDX-License-Identifier: Apache-2.0
import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fingerprint } from './transfer.mjs'
import { journal, listRevisions, readRevision, withDossierWrite } from './revisions.mjs'
import { applyChange, ballotFor, beginChange, checkData, reviewOutcome, viewChange } from './change-control.mjs'
import { reviewRoles } from './review-scope.mjs'

const { directory, encode, filename, publish, readFile, validHash, validId } = journal
const contract = 'tsi.change-event/1'
const requireValue = (ok, message) => { if (!ok) throw new Error(message) }

// One ordered journal per dossier, with a fixed baseline for the life of
// each request. The coordinator retains the key and answers, never the UI.
function timeline(root, id) {
  requireValue(validId(id) && typeof root === 'string' && root.trim(), '档案位置无效')
  const base = resolve(root)
  const dir = join(base, 'changes-' + id)
  const list = listRevisions(base, id)
  const latest = list.at(-1)?.hash
  requireValue(latest, '档案不存在')
  const lookup = hash => {
    const item = list.find(row => row.hash === hash)
    requireValue(item, '档案版本哈希无效')
    const record = readRevision(base, id, item.version)
    requireValue(record.hash === hash, '档案已变化')
    return record
  }
  const used = new Set()
  const audit = []
  let state, head = null

  function step(command, secret) {
    checkData(command)
    if (command.type === 'open') {
      requireValue(!used.has(command.id) && (!state || (state.closed && command.from === state.target.hash)),
        '请先关闭当前变更，下一申请须从已关闭版开始且不得重用编号')
      state = beginChange(command, lookup, secret)
      used.add(command.id)
    } else {
      requireValue(state && secret === null, '请先创建变更')
      applyChange(state, command, lookup)
    }
  }

  function receipt(record) {
    head = record.hash
    const { version, hash, recordedAt, command } = record
    // Show submission progress without disclosing raw blind codes, secret
    // keys or the first assessment to the second reviewer.
    const entry = { version, hash, recordedAt, type: command.type, id: state.id, round: state.round,
      binding: state.binding, target: state.target.version, targetHash: state.target.hash }
    if (command.type === 'vote') {
      entry.seat = Object.keys(state.team).find(k => state.team[k] === command.answer.reviewer)
      entry.outcome = reviewOutcome(state.votes)
      if (entry.outcome.independent !== 'PENDING') {
        entry.decisions = Object.entries(state.votes).map(([seat, { status, refs }]) => ({ seat, status, refs }))
      }
    } else if (command.type === 'opinion') {
      Object.assign(entry, { role: command.role, reviewer: command.reviewer, items: command.items })
    } else {
      entry.owner = state.team.owner
      entry.ref = command.responseRef ?? command.recordRef ?? command.requestRef
      if (command.type === 'open') {
        entry.from = state.base.version
        entry.fromHash = state.base.hash
        entry.reason = state.reason
      }
      if (command.type === 'advance') {
        entry.retained = state.tasks.filter(t => t.opinion).map(t => t.id)
        entry.recheck = state.tasks.filter(t => !t.opinion).map(t => t.id)
        entry.removed = state.removed
      }
    }
    audit.push(entry)
  }

  if (directory(dir).exists) {
    for (const [i, name] of readdirSync(dir).sort().entries()) {
      try {
        const text = readFile(join(dir, name))
        const record = JSON.parse(text)
        const { hash, ...body } = record
        if (name !== filename(i + 1) || record.version !== i + 1 || encode(record) !== text ||
            record.contract !== contract || record.parent !== head || record.dossierId !== id ||
            record.authorized !== false || fingerprint(body) !== hash ||
            new Date(record.recordedAt).toISOString() !== record.recordedAt) throw new Error()
        step(record.command, record.secret)
        if (record.binding !== state.binding) throw new Error()
        receipt(record)
      } catch { throw new Error('变更记录链校验失败') }
    }
  }

  function view() {
    requireValue(state, '变更尚未创建')
    const result = viewChange(state)
    const stale = state.target.hash !== latest
    return { ...result, stale, latest, head, canClose: !stale && result.canClose, audit }
  }
  function commit(parent, command) {
    requireValue(head === parent && (head === null || validHash(parent)), '变更基线过期')
    checkData(command)
    const secret = command.type === 'open' ? randomBytes(32).toString('hex') : null
    step(command, secret)
    requireValue(command.type === 'advance' || state.target.hash === latest, '档案已换版，请先更新变更')
    const body = { contract, dossierId: id, version: audit.length + 1, parent, recordedAt: new Date().toISOString(),
      authorized: false, binding: state.binding, secret, command }
    const record = { ...body, hash: fingerprint(body) }
    publish(base, dir, record)
    receipt(record)
    return view()
  }
  function packet(role) {
    requireValue(state && state.target.hash === latest && !state.closed, '请先核对当前档案版本和变更状态')
    if (!reviewRoles.includes(role)) return ballotFor(state, role)
    const tasks = state.tasks.filter(t => t.role === role && !t.opinion)
      .map(({ id, role, step, refs, checks, unresolved, digest }) => ({ id, role, step, refs, checks, unresolved, digest }))
    requireValue(tasks.length, '该岗位没有待填写的意见')
    const refs = new Set(tasks.flatMap(t => t.refs))
    const checks = new Set(tasks.flatMap(t => t.checks))
    const report = state.target.report
    const records = Object.values(report.tables).flat().filter(r => refs.has(r.ref)).map(row => {
      const { authorizationRef, reviewer, ...data } = row
      return Object.hasOwn(row, 'reviewer') ? { ...data, hasReviewer: Boolean(reviewer) } : data
    })
    return { id: state.id, dossierId: id, binding: state.binding, role, reviewer: state.team[role],
      from: state.base.version, to: state.target.version, tasks, records,
      findings: report.findings.filter(f => checks.has(f.id)) }
  }
  return { view, packet, commit }
}

export function readChange(root, id) { return timeline(root, id).view() }
export function changePacket(root, id, role) { return timeline(root, id).packet(role) }
export function submitChange(root, id, parent, command) {
  requireValue(typeof root === 'string' && root.trim(), '档案位置无效')
  return withDossierWrite(resolve(root), id, () => timeline(root, id).commit(parent, command))
}
