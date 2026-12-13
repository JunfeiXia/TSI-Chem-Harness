// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import schema from '../providers/intake.json' with { type: 'json' }

const esc = v => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const lookup = (map, k) => esc(Object.hasOwn(map, k) ? map[k] : k)
const code = v => `<code>${esc(v)}</code>`
const steps = ids => ids.length ? ids.map(code).join(' · ') : '无'
const domains = { balance: '物料收支', impurity: '杂质交接', equipment: '设备适配', supply: '供应核验', compliance: '合规范围' }
const labels = { REVIEWABLE: '可提审', PASS: '已覆盖', NEEDS_REVIEW: '待复核', UNKNOWN: '待核',
  CONDITIONAL: '部分覆盖', CONFLICT: '有冲突', BLOCK: '有冲突' }
export const reasons = {
  source_verified: '来料记录已核验', scope_covered: '范围与期间已覆盖', scope_changed: '档案范围与申请不符',
  balanced: '工序收支相等', allocated: '分配量与可用量一致', contained: '实测在接收范围内',
  volume_covered: '容量覆盖需求', unverified_record: '记录未核实', explicit_rejection: '存在明确否决',
  ambiguous_records: '多份记录同时适用', missing_record: '缺少记录', outside_or_missing_window: '有效期不覆盖申请',
  incomplete_window: '仅覆盖部分时段', missing_capability: '缺少设备能力记录', invalid_volume_or_unit: '容积或单位无效',
  disjoint_volume: '容量与需求无交集', partial_volume: '容量仅部分覆盖', missing_origin: '缺少来源批次',
  missing_assay_or_limits: '缺少实测或接收要求', disjoint: '实测与接收区间无交集', partial_coverage: '区间部分重叠',
  different_method: '检测方法不同', different_material: '指定杂质不同', invalid_interval_or_unit: '区间或单位无效',
  zero_mass: '输入或产出为零', invalid_mass_or_unit: '质量或单位无效', unbalanced_step: '工序收支不平',
  overdrawn_lot: '累计领用超出可用量', unverified_allocation: '领用依据未核实', unaccounted_remainder: '余量去向待核'
}
function badge(status) {
  const tone = ['CONFLICT', 'BLOCK'].includes(status) ? 'red' : ['REVIEWABLE', 'PASS'].includes(status) ? 'green' : 'amber'
  return `<strong class="${tone}">${lookup(labels, status)}</strong>`
}
function table(headers, rows) {
  if (!rows.length) return '<p class="none">无</p>'
  return `<table><thead><tr>${headers.map(v => `<th scope="col">${v}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map((v, i) => `<td data-label="${headers[i]}">${v}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}
function fieldChanges(changes) {
  const rows = []
  for (const { table: key, ref, kind, fields } of changes) {
    const sheet = schema.sheets.find(s => s.key === key)
    const change = lookup({ added: '新增', removed: '删除', changed: '修改' }, kind)
    const cell = v => v == null ? '空值' : code(v)
    for (const { key: field, before, after } of fields) {
      const title = sheet?.columns.find(c => c.key === field)?.title ?? field
      rows.push([esc(sheet?.title ?? key), code(ref), change, esc(title),
        kind === 'added' ? '—' : cell(before), kind === 'removed' ? '—' : cell(after)])
    }
  }
  return table(['工作表', '原件号', '操作', '字段', '变更前', '变更后'], rows)
}
function verdict(finding) {
  if (!finding) return '无此项'
  return `${badge(finding.status)} · ${lookup(reasons, finding.reason)}
    <small>原件 ${steps(finding.refs)}</small>`
}
function findingTable(rows) {
  return table(['核查项', '变化', '变更前', '变更后'], rows.map(({ id, label, before, after }) => {
    const f = after ?? before
    return [lookup(domains, f.domain) + (f.step ? ' · ' + code(f.step) : '') + '<small>' + code(id) + '</small>',
      label, verdict(before), verdict(after)]
  }))
}
function sections(diff) {
  const changed = new Map(diff.findings.map(f => [f.id, f]))
  const open = diff.unresolved.map(after => {
    const { id } = after
    const before = changed.has(id) ? changed.get(id).before : after
    const label = !before || before.status === 'PASS' ? '新增缺口' : changed.has(id) ? '仍需复核' : '未变'
    return { id, before, after, label }
  })
  const other = []
  const resolved = []
  for (const change of diff.findings) {
    const { before, after } = change
    // A check removed with its underlying row was not re-examined.
    if (!after) other.push({ ...change, label: '已移除' })
    else if (after.status === 'PASS') {
      if (before && before.status !== 'PASS') resolved.push({ ...change, label: '已解除' })
      else other.push({ ...change, label: before ? '依据变化' : '新增核查' })
    }
  }
  return { open, other, resolved }
}
const css = `
*{box-sizing:border-box}body{margin:0;background:#f3f6f7;color:#172e38;font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif}
main{max-width:1120px;margin:24px auto;background:white;padding:25px 32px;border-top:5px solid #067c6d;overflow-wrap:anywhere}
header,.summary,.impact{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
header{color:#00695e;font-weight:600}h1{font-size:25px;line-height:1.35;margin:16px 0}h2{font-size:17px;margin:22px 0 9px;break-after:avoid}
small,p{color:#536c79}p{margin:10px 0}small{display:block;margin-top:4px;font-size:.9em}
.summary{background:#f3f8f8;border:1px solid #d6e5e5;padding:16px 20px;border-radius:8px}
.summary div{font-weight:600}.summary strong{display:inline-block;margin-top:3px;font-size:17px}
.impact{justify-content:flex-start;gap:10px 26px;margin:12px 0}.impact b{font-weight:500;color:#526b77;margin-right:6px}
.red{color:#a22d25}.green{color:#006855}.amber{color:#915300}
code{font: .95em/1.5 Consolas,monospace;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:8px 10px;border-bottom:1px solid #dae4e7;text-align:left;vertical-align:top}
th{background:#ebf1f3;font-weight:600;white-space:nowrap}tr{break-inside:avoid}td{max-width:24em}
td:nth-child(2){min-width:6em}.none{border-top:1px solid #dae4e7;padding:8px 0 0}
footer{margin-top:20px;padding-top:10px;border-top:2px solid #d6e5e5;color:#536c79;font-size:12px}
@media screen and (max-width:740px){
main{margin:0;padding:18px 14px}.summary{display:grid;grid-template-columns:1fr 1fr;padding:14px}
table,tbody,tr,td{display:block}thead{display:none}tr{padding:6px 0;border-top:1px solid #dae4e7}
td{max-width:none;border:0;padding:4px 0 4px 5.6em;position:relative}
td::before{content:attr(data-label);position:absolute;left:0;color:#536c79}}
@page{size:A4;margin:12mm}
@media print{body{background:white;font-size:10pt}main{margin:0;padding:8px 0}h1{font-size:16pt;margin:8px 0}
table{font-size:9pt}th,td{padding:5px}h2{font-size:12pt;margin:14px 0 6px}.summary{padding:9px}.summary strong{font-size:12pt}
thead{display:table-header-group}code{font-size:8pt}footer{font-size:9pt}}`
const styleHash = createHash('sha256').update(css).digest('base64')

export function renderRevisionDiff(diff) {
  if (diff.contract !== 'tsi.revision-diff/1' || diff.authorized !== false ||
      typeof diff.synthetic !== 'boolean') throw new TypeError('Expected a read-only revision comparison')
  const { before, after, changes } = diff
  const { open, resolved, other } = sections(diff)
  const name = r => r.version == null ? '未归档' : '版本 ' + esc(r.version)
  const labels = Object.entries(domains).map(([key, title]) => [title, badge(before.domains[key]), badge(after.domains[key])])
  const keys = s => Object.entries(s.scopes.steps).map(([k, v]) => code(k) + ' · ' + code(v)).join('<br>')
  const title = `档案 ${esc(diff.dossierId)} · 工程变更对照`
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${styleHash}'; base-uri 'none'; form-action 'none'">
<title>${title}</title><style>${css}</style></head><body><main>
<header><span>TSI Chem　/　工程档案</span><span>${diff.synthetic ? '虚构演练' : '脱敏资料 · 限授权范围'}</span></header>
<h1>${title}</h1>
<div class="summary"><div>变更前 · ${name(before)}<br>${badge(before.status)}</div>
<div>变更后 · ${name(after)}<br>${badge(after.status)}</div>
<div>原件变化<br><strong>${changes.length} 条</strong></div>
<div>未解除<br><strong>${open.length} 项</strong></div>
<div>已解除<br><strong>${resolved.length} 项</strong></div></div>
<div class="impact"><span><b>直接影响</b>${steps(diff.directSteps)}</span>
<span><b>下游影响</b>${steps(diff.downstreamSteps)}</span>
<span><b>全线范围或检查</b>${diff.globalChanged ? '有变化' : '未变'}</span></div>
<h2>变更明细</h2>${fieldChanges(changes)}
<h2>未解除的检查项</h2>${findingTable(open)}
<h2>已解除的检查项</h2>${findingTable(resolved)}
${other.length ? '<h2>其他检查项变化</h2>' + findingTable(other) + '<p>移除检查项不计作解除。</p>' : ''}
<h2>分项结论</h2>${table(['领域', '变更前', '变更后'], labels)}
<h2>版本与范围核对</h2>${table(['摘要', '变更前', '变更后'], [
  ['工序范围', keys(before), keys(after)],
  ['整线范围', code(before.scopes.line), code(after.scopes.line)],
  ['报告摘要', code(before.digest), code(after.digest)],
  ['版本哈希', code(before.hash ?? '未归档'), code(after.hash ?? '未归档')],
  ['核查引擎', code(before.engine ?? '未记录'), code(after.engine ?? '未记录')]
])}
<footer>请按对应版本核对原件编号。摘要用于比对内容，不能代替签名。核查结果不构成试验、生产或设备使用授权。</footer>
</main></body></html>`
}
