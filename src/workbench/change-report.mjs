// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'

const roles = { research: '研发', process: '工艺', equipment: '设备', quality: '质量', ehs: 'EHS', procurement: '采购' }
const stages = { REVIEW: '评审中', REWORK: '待整改', DISPUTE: '待仲裁', READY: '可登记关闭', CLOSED: '已关闭' }
const reasons = { SUPPLIER: '供应变更', PROCESS: '工艺变更', EQUIPMENT: '设备变更',
  ALLOCATION: '批次分配', LINE: '产线调整', EVIDENCE: '补充依据' }
const outcomes = { ALIGNED: '两人一致', DISPUTED: '存在分歧', ADJUDICATED: '已仲裁' }
const reviews = { REVIEWABLE: '可提审', NEEDS_REVIEW: '待复核', CONFLICT: '有冲突' }
const disposition = { NEW: '新增', RECHECK: '重新核对', CHANGED: '范围已变', RETAINED: '沿用' }
const verdicts = { ACCEPT: '接受', REWORK: '退回补充', REJECT: '反对' }
const notes = { SUPPORTED: '依据充分', MISSING: '缺少依据', SCOPE: '范围不符', CLARIFY: '需要澄清',
  CONTRADICTION: '证据矛盾', OBJECTION: '专业异议' }
const events = { open: '提出变更', opinion: '岗位意见', vote: '独立复核', advance: '换版回应', close: '登记关闭' }
const topics = { step: '工序收支', allocation: '批次分配', source: '来料', qualification: '供应资质',
  fit: '设备能力', inspection: '设备检验', scope: '合规范围' }
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const label = (map, key) => Object.hasOwn(map, key) ? map[key] : '待核对'
const code = s => `<code>${esc(s)}</code>`
const ids = values => values.length ? values.map(code).join('、') : '无'
const version = n => 'R' + esc(n)
const step = task => task.step ? code(task.step) : '全局'
const seats = submitted => ['A', 'B', 'C'].filter(s => submitted.includes(s))
const note = (verdict, reason) => `${label(verdicts, verdict)} · ${label(notes, reason)}`

function table(headers, rows) {
  return `<table><thead><tr>${headers.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map((cell, i) =>
      `<td data-label="${headers[i]}">${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}

// Show only a collective outcome. Neither the code, named voter, raw answer,
// individual decision nor its supporting records belong in this export.
function collective({ independent, verdict }, submitted) {
  if (!submitted.includes('A') || !submitted.includes('B') ||
    (independent === 'ADJUDICATED' && !submitted.includes('C')) || !Object.hasOwn(outcomes, independent)) {
    return '待收齐'
  }
  return outcomes[independent] + (independent === 'DISPUTED' ? ' · 待仲裁' : ' · ' + label(reviews, verdict))
}

function openItems({ unresolved, tasks }) {
  if (!unresolved.length) return '<p>目标档案没有未决检查。请另核对岗位意见与独立复核进度。</p>'
  // The coordinator view has IDs, not the severity or reasons of each check.
  return table(['未决检查', '责任岗位与任务'], unresolved.map(id => {
    const [domain, kind] = id.split('.')
    const topic = domain === 'impurity' ? '杂质交接' : label(topics, kind)
    const owners = tasks.filter(t => t.unresolved.includes(id)).map(t => label(roles, t.role) + ' ' + step(t))
    return [topic + '<small>' + code(id) + '</small>', owners.join('、') || '请复核任务分派']
  }))
}

function assignments(tasks) {
  const rows = []
  for (const [key, name] of Object.entries(roles)) {
    for (const task of tasks.filter(t => t.role === key)) {
      const o = task.opinion
      const action = o ? `<b>${note(o.verdict, o.reason)}</b><small>${version(o.version)} · ${code(o.noteRef)}</small>`
        : '<b class="warn">待填写</b>'
      const previous = task.previous ? '上轮 ' + code(task.previous) : '上轮无意见'
      rows.push([name + ' · ' + code(task.reviewer), step(task) + `<small>未决 ${task.unresolved.length} 项</small>`,
        label(disposition, task.disposition) + `<small>${previous}</small>`, action, o ? ids(o.refs) : '—'])
    }
  }
  return table(['岗位与复核人', '任务', '本轮安排', '有效意见单', '引用原件'], rows)
}

function receipt(e) {
  switch (e.type) {
    case 'open':
      return [code(e.owner), `申请单 ${code(e.ref)} · ${label(reasons, e.reason)} · ${version(e.from)} → ${version(e.target)}`]
    case 'advance':
      return [code(e.owner), `回应凭据 ${code(e.ref)}<small>沿用 ${e.retained.length} 项 · 重审 ${e.recheck.length} 项 · 移除 ${e.removed.length} 项</small>`]
    case 'opinion':
      return [label(roles, e.role) + ' · ' + code(e.reviewer), e.items.map(i =>
        `${code(i.noteRef)} · ${code(i.task)} · ${note(i.verdict, i.reason)}`).join('<br>')]
    case 'vote':
      return ['席位 ' + (seats([e.seat])[0] ?? '—'), collective(e.outcome, (e.decisions ?? []).map(d => d.seat))]
    case 'close':
      return [code(e.owner), '关闭凭据 ' + code(e.ref)]
    default:
      throw new TypeError('未知变更事件')
  }
}

function history(audit) {
  return table(['序号与时间（UTC）', '申请与轮次', '事件', '执行者', '记录与回应凭据'], audit.map(e => {
    const [actor, evidence] = receipt(e)
    return [`#${esc(e.version)}<small>${esc(e.recordedAt.replace('T', ' ').replace(/Z$/, ''))}</small>`,
      `${code(e.id)} · 第 ${esc(e.round)} 轮<small>目标 ${version(e.target)}</small>`,
      label(events, e.type), actor, evidence]
  }))
}

const css = `
*{box-sizing:border-box}
body{margin:0;background:#f1f6f6;color:#153441;font:14px/1.55 "Segoe UI","Microsoft YaHei",sans-serif}
main{max-width:1140px;padding:24px 32px;margin:18px auto;background:white;border-top:5px solid #097269;overflow-wrap:anywhere}
header,.summary,.scope{display:flex;align-items:center;gap:8px 18px;flex-wrap:wrap}
header,.summary{justify-content:space-between}header{font-weight:600;color:#08665e}
h1{font-size:25px;margin:10px 0}h2{font-size:17px;margin:20px 0 6px;break-after:avoid}
small,p,footer{color:#4b6570}small{display:block;font-size:.94em}p{margin:7px 0}
.notice{font-weight:600;color:#744609;background:#fff7e8;padding:9px 13px}
.summary{margin:13px 0;background:#eff7f6;border:1px solid #c6e0dc;border-radius:8px;padding:14px 17px}
strong{display:block;font-size:16px;color:#07645c}.warn{color:#964d08}.bad{color:#a22c26}
.scope{margin-top:8px}code{font:.95em/1.5 Consolas,monospace;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:8px;text-align:left;vertical-align:top;border-bottom:1px solid #d5e2e6}
th{background:#ebf2f3;white-space:nowrap;font-weight:600}td{max-width:26em}tr{break-inside:avoid}
footer{font-size:12px;border-top:2px solid #d5e2e6;margin-top:18px;padding-top:8px}
@media screen and (max-width:760px){main{padding:15px;margin:0}.summary{display:grid;grid-template-columns:1fr 1fr}
table,tbody,tr,td{display:block}thead{display:none}tr{padding:5px 0;border-top:1px solid #d5e2e6}
td{border:0;max-width:none;padding:4px 0 4px 8.5em;position:relative}
td::before{content:attr(data-label);position:absolute;left:0;color:#526d7b}}
@page{size:A4;margin:11mm 11mm 17mm}
@media print{body{background:white;font-size:10pt}main{padding:5px 0;margin:0}
h1{font-size:16pt;margin:6px 0}h2{font-size:12pt;margin:11px 0 4px}
table{font-size:9pt}th,td{padding:4px 5px}thead{display:table-header-group}
.summary{padding:8px;margin:6px 0}strong{font-size:11pt}code{font-size:8pt}
footer{position:fixed;bottom:-12mm;width:100%;font-size:8pt;padding-top:4px}}`
const styleHash = createHash('sha256').update(css).digest('base64')

export function renderChangeReport(report) {
  if (report?.contract !== 'tsi.change/1' || report.authorized !== false ||
      typeof report.synthetic !== 'boolean' || !Array.isArray(report.audit) || !report.audit.length ||
      !Object.hasOwn(stages, report.stage)) throw new TypeError('需要只读变更记录及历史事件')
  const r = report
  const { before, after } = r
  const submitted = seats(r.submitted)
  const title = `档案 ${esc(r.dossierId)} · 变更 ${esc(r.id)}`
  const warning = r.synthetic ? '虚构演练，不能作为真人意见或授权依据。' : '脱敏资料，仅供授权范围内核对。'
  const stale = r.stale || r.latest !== after.hash
  const stage = stale && r.stage === 'READY' ? '原轮次已完成评审' : stages[r.stage]
  const closure = r.closed ? `由 ${code(r.closed.owner)} 登记关闭，凭据 ${code(r.closed.recordRef)}。`
    : !stale && r.canClose ? '本轮资料评审可登记关闭。' : '当前尚不能登记关闭。'
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${styleHash}'; base-uri 'none'; form-action 'none'">
<title>${title} · 工程变更核对单</title><style>${css}</style></head><body><main>
<header><span>TSI Chem　/　工程变更核对单</span><span>协调人留存 · 第 ${esc(r.round)} 轮</span></header>
<h1>${title}</h1><p class="notice">${warning}评审结果不构成试验、设备使用或生产授权。</p>
<p>申请人 ${code(r.owner)}　申请单 ${code(r.requestRef)}　${label(reasons, r.reason)}</p>
<div class="summary"><div>变更状态<strong>${stage} · ${esc(r.stage)}</strong></div>
<div>基线 → 目标<strong>${version(before.version)} → ${version(after.version)}</strong></div>
<div>未决检查<strong class="${r.unresolved.length ? 'bad' : ''}">${r.unresolved.length} 项</strong></div>
<div>待处理任务<strong>${esc(r.recheck)} / ${r.tasks.length}</strong></div>
<div>沿用意见<strong>${esc(r.retained)} 项</strong></div></div>
${stale ? '<strong class="bad">目标版本已过期。历史意见与关闭记录仅适用于原目标版本，不能覆盖最新档案。</strong>' : ''}
<p>${closure}　独立复核 · ${collective(r, submitted)}　已交卷席位 · ${ids(submitted)}</p>
<h2>基线与目标</h2>
${table(['版本', '档案核查', '版本哈希'], [[before, '基线'], [after, '目标']].map(([v, side]) =>
    [side + ' ' + version(v.version), label(reviews, v.status), code(v.hash)]))}
<div class="scope"><span>原件变化 · ${r.changes.length} 条</span><span>直接影响 · ${ids(r.directSteps)}</span>
<span>下游影响 · ${ids(r.downstreamSteps)}</span><span>全线范围或检查 · ${r.globalChanged ? '有变化' : '未变'}</span></div>
<h2>未决检查与分工</h2>${openItems(r)}
<h2>本轮岗位任务</h2>
<p>待处理岗位 · ${r.pendingRoles.map(k => label(roles, k)).join('、') || '无'}　已移除任务 · ${ids(r.removed)}</p>
${assignments(r.tasks)}
<p>沿用意见按意见单所列版本查找引用原件。上轮意见单仅供追溯，移除任务不计为解除缺口。</p>
<h2>当前记录核对</h2>
${table(['摘要类型', 'SHA-256'], [
  ['当前轮次绑定', code(r.binding)], ['变更记录头哈希', code(r.head)], ['最新档案版本哈希', code(r.latest)]
])}
<h2>档案变更历史 · ${r.audit.length} 条</h2>
<p>按事件序号列出本档案历次申请。独立复核只列席位与汇总状态，不展示个人答卷。</p>
${history(r.audit)}
<footer>${title} · 第 ${esc(r.round)} 轮　${warning}关闭仅针对资料评审，不构成操作授权。</footer>
</main></body></html>`
}
