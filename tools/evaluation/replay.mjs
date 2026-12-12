// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assessLedger } from '../../src/core/ledger.mjs'
import { assessSchedule } from '../../src/core/schedule.mjs'
import { summarize } from '../../src/core/review.mjs'
import { makeBlindSet, scoreBlindSet } from './blind.mjs'
import { referenceCases } from './cases.mjs'

const cutoff = '2026-11-01'
const seed = 'tsi-synthetic-v1'
const levels = ['A', 'B', 'C']

export function exercise() {
  const set = makeBlindSet(referenceCases(), cutoff, seed)
  const answers = { A: [], B: [], C: [] }
  for (const { code, input } of set.sheets) {
    const { findings } = assessLedger(input)
    const all = [...findings, ...assessSchedule(input).map(f => ({ ...f, level: 'C' }))]
    for (const level of levels) {
      const checked = all.filter(f => f.level <= level)
      answers[level].push({ code, status: summarize(checked) })
    }
  }
  const scores = Object.fromEntries(levels.map(k => [k, scoreBlindSet(set.key, answers[k])]))
  return { ...set, answers, scores, cutoff, synthetic: true }
}

function render({ scores, digest }) {
  const lines = ['# P3 规则回放 · 虚构数据', '',
    '40 份人工构造的输入，来自两套虚构流程。预期结果随代码公开，用于回归检查。未进行专家盲评，不能据此估计真实准确率、风险或节省的工时。', '',
    '| 分组 | 核查范围 | 匹配预期 | 关键冲突漏报 | 严重误放 | 误拒 | 待核 |',
    '|---|---|---:|---:|---:|---:|---:|']
  const names = { A: 'A · 批号连接与拓扑', B: 'B · 加单步量纲与收支', C: 'C · 再加全局分配、复核与排程' }
  for (const [split, title] of [['development', '开发组'], ['holdout', '留出组']]) {
    for (const mode of levels) {
      const s = scores[mode][split]
      lines.push('| ' + [title, names[mode], s.exact + ' / ' + s.total,
        s.criticalMisses, s.severeFalsePasses, s.falseRejections, s.needsReview].join(' | ') + ' |')
    }
  }
  lines.push('', '本表只评 P3 网络及其排程。两组各含 10 个预设关键冲突、5 个待核和 5 个资料齐备案例。关键冲突被判为待核或资料齐备均记作漏报，其中判为资料齐备另记严重误放。误拒仅统计应齐备而判为冲突的案例。', '',
    '输入及参考标签冻结摘要　`' + digest + '`', '')
  return lines.join('\n')
}

function reviewerPages(sheets) {
  const text = ['# 独立复核练习 · 虚构输入', '',
    '每题使用单一组分的物料账。完整的原始结构、复核人和范围见同目录 facts.json。编号用于填写 answers.json。', '']
  const amount = p => p.lot + ' ' + p.amount + ' ' + p.unit
  const lot = p => [amount(p), p.material, p.phase, p.basis, p.method || '—', p.disposition].join(' / ')
  const review = r => [r.ref, r.reviewer || '—', r.state, r.withdrawn ? '已撤回' : '未撤回', r.scope.path].join(' / ')
  for (const { code, input: b } of sheets) {
    text.push('## ' + code, '', '目标路径 ' + b.target.path + '，计划 ' + b.target.schedule +
      '，起始批 ' + b.anchor + '。共享资源上限 ' + b.plan.capacity + '。', '',
    '| 输入或事件 | 消耗 | 产出 / 物料 / 相态 / 基准 / 方法 / 去向 | 引用 / 复核人 / 状态 / 撤回 / 路径 |',
    '|---|---|---|---|')
    for (const p of b.sources) text.push('| 输入 | — | ' + lot(p) + ' | ' + review(p.review) + ' |')
    for (const e of b.events) {
      text.push('| ' + e.id + ' ' + e.kind + ' | ' + e.inputs.map(amount).join('、') + ' | ' +
        e.outputs.map(lot).join('、') + ' | ' + review(e.review) + ' |')
    }
    text.push('', '| 任务或预约 | 设备 | 起止时隙 | 申请量 |', '|---|---|---|---:|')
    for (const t of [...b.plan.tasks, ...(b.plan.reservations ?? [])]) {
      text.push('| ' + (t.event ?? t.ref) + ' | ' + (t.asset ?? '—') + ' | ' + t.start + '–' + t.end + ' | ' + t.load + ' |')
    }
    text.push('', '已有预约清单' + (b.plan.reservations ? '已提供。' : '未提供。'), '')
  }
  return text.join('\n')
}

export function exportSet(folder) {
  const data = exercise()
  const save = (name, obj) => writeFileSync(join(folder, name), obj, { flag: 'wx' })
  const json = (name, value) => save(name, JSON.stringify(value, null, 2) + '\n')
  const { digest, sheets, key, answers, scores } = data
  mkdirSync(folder)
  mkdirSync(join(folder, 'reviewer'))
  mkdirSync(join(folder, 'coordinator'))
  json('reviewer/facts.json', { digest, synthetic: true, sheets })
  save('reviewer/cases.md', reviewerPages(sheets))
  json('reviewer/answers.json', { digest, answers: sheets.map(({ code }) => ({ code, status: '' })) })
  save('reviewer/README.md', [
    '# 虚构批次独立复核练习', '',
    '阅读 [匿名题册](cases.md)，完整事实见 facts.json。按匿名编号在 answers.json 副本中填写 status，另可填 seconds 记录实际秒数。保留文件顶部摘要，逐题填写，不修改编号。', '',
    '核查同一组分、相态、基准与方法。检查来源与祖先、分流合批、返工新批号、回收余料、输入输出收支、全局分配、复核范围与时序。抽象时隙首尾都算占用，独占设备不可同时用于两步。时隙内各任务与已有预约合计不得超过容量。', '',
    '明确矛盾填 CONFLICT，只有资料缺失或适用范围不明填 NEEDS_REVIEW，全部有据才填 REVIEWABLE。确定冲突优先。没有现场授权含义。', ''
  ].join('\n'))
  json('coordinator/reference.json', { digest, key })
  json('coordinator/replay.json', { digest, synthetic: true, answers, scores, cutoff })
  save('report.md', render(data))
}

export function scoreFile(path) {
  const { key, digest } = makeBlindSet(referenceCases(), cutoff, seed)
  const submitted = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  if (submitted?.digest !== digest) throw new TypeError('Exercise revision does not match')
  return { digest, synthetic: true, scores: scoreBlindSet(key, submitted.answers) }
}

if (import.meta.main) {
  const [cmd = 'report', path, ...extra] = process.argv.slice(2)
  try {
    if (!extra.length && cmd === 'report' && !path) console.log(render(exercise()))
    else if (!extra.length && cmd === 'export' && path) exportSet(path)
    else if (!extra.length && cmd === 'score' && path) console.log(JSON.stringify(scoreFile(path), null, 2))
    else throw new TypeError('Usage: node tools/evaluation/replay.mjs [report|export NEW_FOLDER|score ANSWERS.json]')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
