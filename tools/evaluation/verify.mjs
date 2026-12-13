// SPDX-License-Identifier: Apache-2.0
import { randomBytes } from 'node:crypto'
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fingerprint } from '../../src/core/transfer.mjs'
import { verificationDemo, verificationIds, verifyFacts } from '../../src/index.mjs'
import { prepareReview, evaluateReview } from './adjudication.mjs'
import { buildSheet } from './sheet.mjs'
import pkg from '../../package.json' with { type: 'json' }

// Authored expectations for public regression only. Never attached to an
// independent cohort. Deliberate disagreements exercise the third role.
const expected = {
  V01: ['REVIEWABLE', 'R1 R2'], V02: ['CONFLICT', 'R2'], V03: ['CONFLICT', 'R1 R2'],
  V04: ['NEEDS_REVIEW', 'R1 R2'], V05: ['CONFLICT', 'C1 R1'], V06: ['NEEDS_REVIEW', 'D2'],
  V07: ['NEEDS_REVIEW', 'V1'], V08: ['CONFLICT', 'J1'], V09: ['REVIEWABLE', 'R1 R2 R3'],
  V10: ['CONFLICT', 'R2 R3'], V11: ['NEEDS_REVIEW', 'R2 R3'], V12: ['NEEDS_REVIEW', 'X1 V1 J1'],
  V13: ['NEEDS_REVIEW', 'C3 R3'], V14: ['NEEDS_REVIEW', 'C1 D1 J1'],
  V15: ['CONFLICT', 'J2'], V16: ['CONFLICT', 'R1 R2 C3 R3']
}
const code = v => typeof v === 'string' && /^[A-Z]{1,4}[0-9]{1,8}$/.test(v)
const json = v => JSON.stringify(v, null, 2) + '\n'
const digest = row => ({ ...row, freeze: fingerprint(row) })

export function demoCohort() {
  return { contract: 'tsi.cohort/1', synthetic: true, authorizationRef: null, cutoff: '2026-07-01',
    cases: verificationIds.map(id => {
      const input = verificationDemo(id).facts
      return { id, date: input.scope.end, family: input.scope.process, source: id < 'V09' ? 'S1' : 'S2', input }
    }) }
}

function prediction({ id, input }) {
  const { findings, status } = verifyFacts(input)
  const cited = findings.filter(f => status === 'REVIEWABLE' || f.status !== 'PASS')
  // Scope is always attached for inspection. Count the specific evidence
  // separately so a blanket scope citation cannot inflate the hit rate.
  const refs = [...new Set(cited.flatMap(f => f.refs).filter(ref => ref !== input.scope.ref))]
  return { id, status, refs }
}

export function freezeCohort(cohort, seed = randomBytes(32).toString('hex')) {
  const { contract, synthetic, authorizationRef, cutoff, cases } = cohort
  if (contract !== 'tsi.cohort/1' || Object.keys(cohort).length !== 5 || typeof synthetic !== 'boolean' ||
      !(synthetic ? authorizationRef === null : code(authorizationRef)) ||
      !Array.isArray(cases) || !cases.length || cases.length > 500 ||
      cases.some(c => ![c.id, c.source, c.family].every(code))) throw new Error('Invalid cohort')
  const { key, sheets } = prepareReview(cases, cutoff, seed)
  if (!['development', 'holdout'].every(split => key.cases.some(c => c.split === split))) {
    throw new Error('Both groups required')
  }
  const predictions = key.cases.map(prediction)
  const coordinator = digest({ contract: 'tsi.freeze/1', version: pkg.version, synthetic, authorizationRef,
    key, predictions })
  return { coordinator, sheets }
}

export function scoreCohort(packet, submissions) {
  const { freeze, ...frozen } = packet
  if (frozen.contract !== 'tsi.freeze/1' || fingerprint(frozen) !== freeze) throw new Error('Invalid freeze')
  const { key, predictions, synthetic, version } = frozen
  const { disputes, ...result } = evaluateReview(key, submissions, predictions)
  return { evaluation: { contract: 'tsi.score/1', version, freeze, synthetic, authorized: false,
    reviewers: Object.fromEntries(Object.entries(submissions).map(([k, v]) => [k, v.reviewer])), ...result }, disputes }
}

function simulate(coordinator) {
  const packet = (role, rows) => ({ digest: coordinator.key.digest, reviewer: 'SIM-' + role,
    answers: rows.map(({ id, codes }) => {
      const [reference, refs] = expected[id]
      const status = role === 'B' && ['V05', 'V16'].includes(id) ? 'NEEDS_REVIEW' : reference
      return { code: codes[role], status, critical: status === 'CONFLICT', refs: refs.split(' ') }
    }) })
  const rows = coordinator.key.cases
  const pair = { A: packet('A', rows), B: packet('B', rows) }
  const first = scoreCohort(coordinator, pair)
  const disputes = rows.filter(r => first.disputes.some(s => s.code === r.codes.C))
  const submissions = { ...pair, C: packet('C', disputes) }
  const final = scoreCohort(coordinator, submissions)
  return { first, final, submissions }
}

function markdown(report, simulation) {
  const note = simulation ? '脚本模拟两人标注与第三人仲裁，预期结果公开，没有人工判断。' :
    '本地提交的复核意见。程序不验证人员身份或独立性。'
  const lines = ['# 工程事实核查 · ' + (report.synthetic ? '虚构案例' : '脱敏样本'), '', note, '',
    '未提交或仍有分歧的案例不计入匹配分母。零分母表示暂无结果。', '',
    '| 分组 | 总数 | 缺票 | 分歧未决 | 仲裁完成 | 匹配 / 可评分 | 冲突漏报 | 关键漏报 | 严重误放 | 误拒 | 引用命中 / 参考 / 系统 |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
  for (const [split, s] of Object.entries(report.scores)) {
    lines.push('| ' + [split === 'development' ? '开发组' : '留出组', s.total, s.pending, s.disputed, s.adjudicated,
      s.exact + ' / ' + s.scored, s.conflictMisses, s.criticalMisses, s.severeFalsePasses, s.falseRejections,
      [s.referenceHits, s.referenceTotal, s.referencePredicted].join(' / ')].join(' | ') + ' |')
  }
  lines.push('', '状态匹配与证据定位分别计数。双方引用按案例去重，计算命中时均排除通用申请编号。', '',
    '| 案例 | 状态 | 参考 | 程序 | 参考原件 | 程序原件 |', '|---|---|---|---|---|---|')
  for (const r of report.rows) {
    lines.push('| ' + [r.id, r.state, r.status ?? '未决', r.prediction.status,
      r.refs.join('、') || '—', r.prediction.refs.join('、') || '—'].join(' | ') + ' |')
  }
  return [...lines, '', '冻结编号 `' + report.freeze + '`', '', '结果仅供复核，不构成生产授权。', ''].join('\n')
}

function read(path) {
  const max = 16 * 1024 * 1024
  if (!lstatSync(path).isFile()) throw new Error('Not a file')
  const fd = openSync(path, 'r')
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > max) throw new Error('Input too large')
    return JSON.parse(readFileSync(fd, 'utf8').replace(/^\uFEFF/, ''))
  } finally { closeSync(fd) }
}

function save(dir, files) {
  mkdirSync(dir, { mode: 0o700 })
  for (const [name, data] of Object.entries(files)) {
    writeFileSync(join(dir, name), typeof data === 'string' ? data : json(data), { flag: 'wx', mode: 0o600 })
  }
}

function reportFiles({ evaluation, disputes }, simulation = false) {
  return {
    'results.json': { ...evaluation, simulatedVotes: simulation }, 'results.md': markdown(evaluation, simulation),
    ...(disputes.length ? { 'review-C.html': buildSheet('C', evaluation.digest, disputes, evaluation.synthetic) } : {})
  }
}

function main([mode, ...args]) {
  const demo = mode === 'demo'
  if ((demo && args.length === 1) || (mode === 'prepare' && args.length === 2)) {
    const input = demo ? demoCohort() : read(args[0])
    const { coordinator, sheets } = freezeCohort(input)
    const page = role => buildSheet(role, coordinator.key.digest, sheets[role], input.synthetic)
    const dir = args.at(-1)
    const files = { 'coordinator.json': coordinator, 'review-A.html': page('A'), 'review-B.html': page('B') }
    if (Buffer.byteLength(json(coordinator)) > 16 * 1024 * 1024) throw new Error('Frozen cohort too large')
    if (demo) files['example.json'] = input
    save(dir, files)
    if (demo) {
      const { first, final, submissions } = simulate(coordinator)
      save(join(dir, 'simulation'), { ...reportFiles(first, true), 'answers-A.json': submissions.A,
        'answers-B.json': submissions.B, 'answers-C.json': submissions.C })
      save(join(dir, 'simulation', 'final'), reportFiles(final, true))
    }
    return { cases: input.cases.length, synthetic: input.synthetic, freeze: coordinator.freeze }
  }
  if (mode === 'score' && [4, 5].includes(args.length)) {
    const [frozen, out, a, b, c] = args
    const submissions = { A: read(a), B: read(b), ...(c ? { C: read(c) } : {}) }
    const result = scoreCohort(read(frozen), submissions)
    save(out, reportFiles(result, Object.values(submissions).some(s => s.reviewer.startsWith('SIM-'))))
    return { unresolved: result.disputes.length, scores: result.evaluation.scores }
  }
  throw new Error('Bad arguments')
}

if (import.meta.main) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))) }
  catch {
    console.error('无法生成评审文件。请核对输入契约、冻结摘要、分卷、引用、分组和全新输出目录。')
    console.error('Usage: verify demo OUT | prepare COHORT OUT | score COORDINATOR OUT A B [C]')
    process.exitCode = 2
  }
}
