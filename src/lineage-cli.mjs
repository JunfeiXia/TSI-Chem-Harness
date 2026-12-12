// SPDX-License-Identifier: Apache-2.0
import { lineageDemo, lineageScenarios } from './index.mjs'

const names = {
  baseline: '完整链路', overdraw: '重复分配', 'merge-mismatch': '合批口径不符',
  'recycle-gap': '回收复核缺失', 'rework-loop': '返工循环引用',
  'resource-clash': '设备与资源冲突', transfer: '换线', combined: '多项缺口'
}
const state = { REVIEWABLE: '材料可复核', CONFLICT: '存在冲突', NEEDS_REVIEW: '待补核',
  UNKNOWN: '待核', BLOCK: '冲突', CONDITIONAL: '部分覆盖' }
const causes = {
  overdrawn_lot: '累计分配超出可用量', unaccounted_remainder: '剩余物料未记去向',
  different_basis: '质量基准不一致', review_pending: '专项复核未完成',
  dependency_cycle: '上下游批号循环引用', unlinked_branch: '无法从末批追溯至该分支',
  asset_overlap: '独占设备被同时占用', shared_overbooked: '共享资源峰值超限',
  scope_changed: '目标配置或路径已变化', precedence_conflict: '下游提前接收',
  applicability_unconfirmed: '适用性未确认', explicit_rejection: '存在明确否决',
  receipt_only: '只有回执', incomplete_window: '证据未覆盖整个窗口'
}
const dispositions = { intermediate: '继续分配', product: '产品', residue: '余料', stock: '结存' }
const row = cells => '| ' + cells.join(' | ') + ' |'

function detail(r) {
  const lines = [
    '## ' + names[r.scenario] + ' · ' + r.scenario, '',
    '关联中试末批 ' + r.anchor + '。P2 评审执行了 ' + r.pilot.checked +
      ' 项核查。P3 的排程使用单独的后续资源池。', '',
    '| 批号 | 上游 | 产生事件 | 可用量（g） | 分配量（g） | 去向 | 使用事件 |',
    '|---|---|---|---:|---:|---|---|'
  ]
  for (const x of r.trace) {
    lines.push(row([x.lot, x.parents.join('、') || '输入', x.producer ?? '—', x.availableG ?? '待核',
      x.allocatedG ?? '待核', dispositions[x.disposition], x.consumers.join('、') || '—']))
  }
  const peak = r.findings.find(f => f.id === 'schedule.shared')?.details
  lines.push('', peak ? '共享资源在时隙 ' + peak.slot + ' 首次达到峰值，申请及预约合计 **' +
    peak.peak + ' / ' + peak.capacity + '** 个虚构单位。' : '排程依据不足，未核算共享资源峰值。', '')
  if (!r.gaps.length) lines.push('当前示例的资料检查没有发现缺口。')
  for (const f of r.findings.filter(x => x.status !== 'PASS')) {
    lines.push('- **' + state[f.status] + ' · ' + (causes[f.reason] ?? f.reason) + '**　`' + f.id +
      '`。' + f.owner + '需' + f.action + '。依据为 ' + (f.refs.join('、') || '待补') + '。')
  }
  lines.push('', '输入快照　`' + r.digest + '`', '')
  return lines.join('\n')
}

const [scenario = 'combined', mode, ...extra] = process.argv.slice(2)
if ((!lineageScenarios.includes(scenario) && scenario !== 'all') ||
    (mode !== undefined && mode !== '--json') || extra.length) {
  console.error('Usage: node src/lineage-cli.mjs [' + [...lineageScenarios, 'all'].join('|') + '] [--json]')
  process.exitCode = 2
} else {
  const reports = (scenario === 'all' ? lineageScenarios : [scenario]).map(lineageDemo)
  if (mode === '--json') console.log(JSON.stringify(scenario === 'all' ? reports : reports[0], null, 2))
  else console.log([
    '# P3 · 批次谱系与跨工序核查', '',
    '虚构单组分账目。E1 分流，E2 合批，E3 返工，E4 回收并单列余料，E5 再合批。所有结果只供核查，不授权试验或生产。', '',
    '| 案例 | 批次与分配 | 排程 | 中试资料 | 汇总 | 缺口 |', '|---|---|---|---|---|---:|',
    ...reports.map(r => row([names[r.scenario], state[r.domains.lineage], state[r.domains.schedule],
      state[r.domains.pilot], state[r.status], r.gaps.length])), '', ...reports.map(detail)
  ].join('\n'))
}
