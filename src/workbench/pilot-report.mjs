// SPDX-License-Identifier: Apache-2.0
import { reasons } from './revision-report.mjs'
import { pilotReasons } from '../core/pilot-review.mjs'

const domains = { handoff: '工艺交接', equipment: '设备适配', schedule: '资源排程', quality: '质量', compliance: '合规', supply: '供应' }
const status = { REVIEWABLE: '可提审', NEEDS_REVIEW: '待核', CONFLICT: '冲突',
  PASS: '已覆盖', UNKNOWN: '待核', CONDITIONAL: '部分覆盖', BLOCK: '冲突' }
const why = { ...reasons, ...pilotReasons }
const esc = value => String(value ?? '—').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const table = (header, rows) => '<div><table><thead><tr>' + header.map(h => '<th>' + h + '</th>').join('') +
  '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(v => '<td>' + esc(v) + '</td>').join('') +
  '</tr>').join('') + '</tbody></table></div>'

export function renderPilotReport(report) {
  const { project, request: r, snapshot, lab, dossier, mapping, findings, plan, quality } = report
  const pending = findings.filter(f => f.status !== 'PASS')
  const ordered = [...pending, ...findings.filter(f => f.status === 'PASS')]
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>中试工程联审 · ${esc(project.id)}</title><style>
*{box-sizing:border-box}body{color:#173340;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif;
max-width:1080px;margin:2em auto;padding:0 4%;overflow-wrap:anywhere}header{border-top:5px solid #097969;
padding-top:16px;color:#11655f;font-weight:700}h1{font-size:26px}h2{font-size:18px;margin-top:26px;break-after:avoid}
div{overflow:auto}table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;
padding:7px;vertical-align:top;min-width:72px;border-bottom:1px solid #d6e1e4}th{background:#eaf5f4}
tr{break-inside:avoid}aside{border-left:4px solid #0c7d70;background:#eff6f6;padding:14px}
footer{margin-top:1.5em;font-size:13px} @media print{div{overflow:visible}body{margin:0;padding:0}
table{table-layout:fixed;font-size:8.5pt}td,th{min-width:0;padding:4px}}</style></head><body>
<header>TSI CHEM HARNESS　/　中试工程联审　·　虚构演练　·　项目快照 V${esc(snapshot?.version)}</header>
<h1>${esc(project.name)}　·　${status[report.status]}</h1>
<p>${esc(project.id)} / ${esc(r.id)}　场地 ${esc(r.site)}　产线 ${esc(r.line)}　${esc(r.start)} 至 ${esc(r.end)}　判定日 ${esc(r.asOf)}</p>
<p>路线 ${esc(r.route)} v${esc(r.routeVersion)}　工艺 ${esc(r.process)} v${esc(r.processVersion)}　规格 ${esc(r.spec)}　目标产出 ${esc(r.scale.amount)} ${esc(r.scale.unit)}</p>
<aside>${findings.length} 项检查中有 ${pending.length} 项待跟进。该结果仅供材料核对，不代表签批、法规判断或开车许可。</aside>
<h2>01　六个领域的材料状态</h2>
${table(Object.values(domains), [Object.keys(domains).map(d => status[report.domains[d]])])}
<h2>02　从小试到中试</h2>
<p>小试 ${esc(lab.requestId)} v${esc(lab.version)}　可比 ${esc(lab.comparison.count)} 批　未纳入 ${esc(lab.pending.join('、') || '无')}　工程档案 ${esc(dossier.id)} v${esc(dossier.version)}</p>
${mapping.length ? table(['小试工序', '中试工序', '设备', '端口 / 物料 / 领用记录'], mapping.map(m =>
    [m.labStep, m.id, m.asset, m.ports.map(p => [p.port, p.material, p.use].join(' / ')).join('，')])) : '<p>未提供工序映射。</p>'}
<p>${quality ? esc('质量要求 ' + quality.ref + ' · ' + quality.metric + ' ' + (quality.analyte ?? '') +
    ' · ' + quality.method + ' v' + quality.methodVersion + ' · ' + quality.basis + ' · ' +
    quality.min + '–' + quality.max + ' ' + quality.unit) : '未提供质量要求。'}</p>
<h2>03　排程与共享资源</h2>
${plan ? table(['任务或预约', '设备', '开始时隙', '结束时隙', '共享负荷'], [...plan.tasks, ...plan.reservations].map(t =>
    [t.event ?? t.ref, t.asset, t.start, t.end, t.load])) : '<p>未提供排程。</p>'}
<h2>04　逐项发现与依据</h2>
${table(['领域', '编号', '状态', '检查结果', '依据', '责任岗位与核对内容'], ordered.map(f =>
    [domains[f.domain], f.id, status[f.status], why[f.reason] ?? f.reason, f.refs.join('、'), f.owner + ' · ' + f.action]))}
<footer>小试快照 ${esc(lab.hash)}<br>工程档案 ${esc(dossier.hash)}<br>范围 ${esc(report.scope)}<br>
项目快照 ${esc(snapshot?.hash)}<br>联审摘要 ${esc(report.digest)}<br>${esc(report.policy)}　·　${esc(report.engine)}</footer>
</body></html>`
}
