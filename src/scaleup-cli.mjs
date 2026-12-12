// SPDX-License-Identifier: Apache-2.0
import { scaleupDemo, scaleupScenarios } from './index.mjs'

const names = {
  baseline: '资料完整', 'handoff-gap': '交接差异', 'equipment-gap': '设备与资源缺口',
  'compliance-gap': '合规材料缺口', transfer: '整线切换', combined: '多项冲突并存'
}
const status = {
  REVIEWABLE: '材料可供复核', NEEDS_REVIEW: '待补核', CONFLICT: '有冲突',
  PASS: '已覆盖', CONDITIONAL: '部分覆盖', UNKNOWN: '待核', BLOCK: '冲突'
}
const domain = { handoff: '工艺交接', equipment: '设备适配', compliance: '合规材料' }
const reasons = {
  partial_coverage: '上游区间仅部分落在接收范围内',
  different_method: '分析方法不一致', missing_assessment: '缺少该段放大评估',
  partial_volume: '有效工作容积仅覆盖部分需求', incomplete_window: '证据未覆盖全部计划日期',
  shared_overbooked: '重叠预约超出共享能力', applicability_unconfirmed: '适用性待核',
  explicit_rejection: '存在明确否决记录', receipt_only: '只有受理回执，缺少结论',
  scope_changed: '原资料范围与新计划不符'
}
const link = f => f.refs.length ? f.refs.map(ref => '`' + ref + '`').join(' · ') : '缺少引用'
const range = x => x.bounds.join('–') + ' ' + x.unit
const overview = r => [r.domains.handoff, r.domains.equipment, r.domains.compliance, r.status]
  .map(x => status[x]).join(' | ')

function report(r) {
  const { target: t, lab } = r
  const lines = [
    '## ' + names[r.scenario] + ' · ' + r.scenario, '',
    '**' + status[r.status] + '**。共 ' + r.findings.length + ' 项已执行检查，' +
      r.gaps.length + ' 项需处理。未执行的中试比较另列。', '',
    '小试 ' + lab.study + ' / ' + lab.revision + '，工艺 ' + lab.process +
      '。批次顺序为 ' + lab.runs.map(x => x.lot).join(' → ') + '。', '',
    '目标为 ' + t.operator + ' 的 ' + t.site + '，' + t.configuration + ' / ' + t.path +
      ' / ' + t.outlet + '，计划窗口 ' + t.start + ' 至 ' + t.end + '。', '',
    '### 工艺交接链', '',
    '| 交接 | 拟用批号 | 本段 | 截至本段 | 中试比较 |',
    '|---|---|---|---|---|'
  ]
  for (const e of r.route) {
    lines.push('| ' + [e.from + ' → ' + e.to, e.plannedLot, status[e.local], status[e.chain],
      e.pilotComparison === 'CHECKED' ? '已比较' : '暂缓比较'].join(' | ') + ' |')
  }
  lines.push('', '| 批次及交接 | 项目 | 输出 | 接收要求 | 核查结果 |', '|---|---|---|---|---|')
  for (const f of r.findings.filter(f => f.details?.output)) {
    const { output, required } = f.details
    const label = output.quantity === 'area' ? '色谱面积' : '组分质量'
    lines.push('| ' + [output.batch + ' · ' + f.id.split('.')[2], label, range(output) + ' / ' + output.method,
      range(required) + ' / ' + required.method, status[f.status]].join(' | ') + ' |')
  }
  const lookup = id => r.findings.find(f => f.id === id)
  lines.push('', '### 设备与共享资源', '',
    '整线路径与用途检查为' + status[lookup('equipment.line').status] + '。', '',
    '| 工序 | 设备依据 | 需求 / 可用范围（mL） | 适配 | 检验记录覆盖期 | 检验 |',
    '|---|---|---|---|---|---|')
  for (const step of ['S1', 'S2', 'S3']) {
    const fit = lookup('equipment.fit.' + step)
    const inspection = lookup('equipment.inspection.' + step)
    const capacity = fit.details
    const dates = inspection.details
    lines.push('| ' + [step, capacity?.asset ?? '待核',
      capacity ? capacity.required.join('–') + ' / ' + capacity.available.join('–') : '待核',
      status[fit.status], dates ? dates.from + ' 至 ' + dates.until : '待核',
      status[inspection.status]].join(' | ') + ' |')
  }
  const pool = lookup('equipment.shared').details
  if (pool) lines.push('', '共享资源峰值为 **' + pool.peak + ' / ' + pool.capacity +
    '** 个虚构槽位，首次峰值在 ' + pool.date + '。')
  const applies = { APPLIES: '适用', UNKNOWN: '待核', NOT_APPLICABLE: '经核不适用' }
  lines.push('', '### 虚构合规材料', '',
    '| 核查事项 | 适用性 | 核定依据 | 材料 | 证据引用 |', '|---|---|---|---|---|')
  for (const f of r.findings.filter(f => f.domain === 'compliance')) {
    lines.push('| ' + [f.action, applies[f.applicability], f.basis ?? '待核',
      status[f.status], link(f)].join(' | ') + ' |')
  }
  lines.push('', '### 需处理的证据和差异', '')
  if (!r.gaps.length) lines.push('示例清单已覆盖。实际工程、安全与合规结论仍需独立确认。')
  for (const f of r.findings.filter(f => f.status !== 'PASS')) {
    const d = f.details
    let explanation = reasons[f.reason] ?? f.reason
    if (d?.available) explanation += '，需求 ' + d.required.join('–') + ' mL，可用 ' + d.available.join('–') + ' mL'
    if (d?.until) explanation += '，记录有效期至 ' + d.until
    lines.push('- **' + status[f.status] + ' · ' + domain[f.domain] + '**　`' + f.id + '`　' + explanation + '。' +
      f.owner + '需' + f.action + '。', '  对应记录为 ' + link(f) + '。')
  }
  if (r.scenario === 'transfer') {
    lines.push('', '小试原始资料和主体活动项仍有对应依据。两段旧放大评估与新配置不符，暂不比较其投影。整线、单机、检验、共享资源及关联的四项合规资料均需重核。')
  }
  lines.push('', '快照 SHA-256　`' + r.digest + '`', '')
  return lines.join('\n')
}

const [scenario = 'combined', mode, ...extra] = process.argv.slice(2)
if ((!scaleupScenarios.includes(scenario) && scenario !== 'all') ||
    (mode !== undefined && mode !== '--json') || extra.length) {
  console.error('Usage: node src/scaleup-cli.mjs [' + [...scaleupScenarios, 'all'].join('|') + '] [--json]')
  process.exitCode = 2
} else {
  const results = (scenario === 'all' ? scaleupScenarios : [scenario]).map(scaleupDemo)
  if (mode === '--json') console.log(JSON.stringify(scenario === 'all' ? results : results[0], null, 2))
  else console.log([
    '# 小试到中试 · 三步工艺交接评审', '',
    '虚构案例 · S1 反应 → S2 分离 → S3 整理。仅核查示例资料，不授权试验、放大或设备操作。', '',
    '| 情景 | 工艺交接 | 设备适配 | 合规材料 | 汇总 | 待处理 |', '|---|---|---|---|---|---:|',
    ...results.map(r => '| ' + names[r.scenario] + ' | ' + overview(r) + ' | ' + r.gaps.length + ' |'),
    '', ...results.map(report)
  ].join('\n'))
}
