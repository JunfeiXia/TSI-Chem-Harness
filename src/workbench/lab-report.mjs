// SPDX-License-Identifier: Apache-2.0
const labels = {
  reaction: '反应', isolation: '分离', purification: '纯化', blending: '混合', finishing: '后处理',
  yield: '收率', assay: '含量', impurity: '杂质', mass: '质量', area: '面积', molar: '摩尔', dry: '干基',
  design: '设计', plan: '计划', results: '结果', observed: '已观察', failed: '小试失败', inconclusive: '结果未定',
  source_gap: '依据有缺口', no_sample: '无样品记录', no_measurement: '无读数', step_mismatch: '采样工序不同',
  analyte_mismatch: '分析对象不同',
  metric_mismatch: '指标不同', method_mismatch: '方法不同', method_version_mismatch: '方法版本不同',
  basis_mismatch: '计量基准不同', unit_mismatch: '单位不同', out_of_window: '不在有效期内',
  withdrawn: '已撤回', use_not_allowed: '用途不符'
}
const explain = codes => codes.map(c => labels[c]).join('、')
const esc = value => String(value ?? '—').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const row = (cells, tag) => '<tr>' + cells.map(v => '<' + tag + '>' + esc(v) + '</' + tag + '>').join('') + '</tr>'
function table(columns, rows) {
  if (!rows.length) return '<p>没有记录</p>'
  return '<div class="scroll"><table><thead>' + row(columns, 'th') + '</thead><tbody>' +
    rows.map(r => row(r, 'td')).join('') + '</tbody></table></div>'
}

const style = `
*{box-sizing:border-box}body{background:#f2f6f6;color:#153743;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif;
 margin:0 auto;max-width:1100px;padding:4vw 3vw;overflow-wrap:anywhere}main{background:white;padding:4%;border-top:5px solid #087b73}
header,footer{font-size:13px;color:#47646a}header{letter-spacing:.04em;color:#087b73;font-weight:700}
h1,h2{line-height:1.3}h1{font-size:26px;margin:10px 0}h2{font-size:18px;margin:32px 0 10px;break-after:avoid}
p{margin:8px 0}.band{background:#e8f6f3;color:#035e58;padding:12px 16px;margin:18px 0;font-size:16px;font-weight:600}
.scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-size:13px}th,td{padding:8px 10px;
 text-align:left;border-bottom:1px solid #d8e2e3;min-width:72px;vertical-align:top}th{background:#edf3f3}
tr{break-inside:avoid}footer{margin-top:32px;border-top:2px solid #087b73;padding-top:10px}
@media print{body,main{background:white;padding:0}body{font-size:10pt}.scroll{overflow:visible}
table{table-layout:fixed;font-size:8.5pt}td,th{min-width:0;padding:4px}thead{display:table-header-group}}
`

export function renderLabReport(report) {
  const { project, request: r, snapshot, target: t, comparison: c, handoff: h, steps, activities,
    batches, measurements, samples, sources, gaps } = report
  const version = snapshot ? '项目快照 V' + snapshot.version : '输入预览 · 未入库'
  const statistic = c.count < 2 ? '不足两批，暂不汇总' :
    '均值 ' + c.mean + t.unit + '　范围 ' + c.min + '–' + c.max + t.unit
  const title = project.id + ' · ' + project.name
  const quantities = new Map(batches.map(b => [b.id, b.value]))
  const issues = new Map(gaps.map(g => [g.source, []]))
  for (const g of gaps) issues.get(g.source).push(g.activity + ' ' + labels[g.reason])
  const values = new Map(samples.map(s => [s.id, []]))
  for (const m of measurements) values.get(m.sample).push(m.id)
  const cite = new Map(sources.map(s => [s.id, []]))
  for (const a of activities) for (const id of a.sources) cite.get(id).push(a.id)
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>小试研发交接 · ${esc(title)}</title><style>${style}</style></head><body><main>
<header>TSI CHEM HARNESS　/　小试研发交接　·　虚构数据　·　${esc(version)}</header>
<h1>${esc(title)}</h1>
<p>${esc(project.purpose)}　·　请求 ${esc(r.id)}　·　判定日 ${esc(r.asOf)}</p>
<p>路线 ${esc(r.route)} v${r.routeVersion}　工艺 ${esc(r.process)} v${r.processVersion}　场地 ${esc(r.site)} / ${esc(r.line)}　规格 ${esc(r.spec)}　计划 ${esc(r.scale.amount)} ${esc(r.scale.unit)}</p>
<div class="band">${c.count} / ${batches.length} 批可比　·　${esc(statistic)}　·　${h.status === 'COMPILED' ? '本项材料已整理' : '仍有缺口'}</div>
<p>比较 ${esc(t.step)} 的${esc(t.analyte ?? '')}${labels[t.metric]}（${esc(t.unit)}），方法 ${esc(t.method)} v${t.methodVersion}，${labels[t.basis]}基准。路线出口 ${esc(h.outputStep)} → ${esc(h.material)}。</p>
<p>同一样品的目标读数先取均值，再按样品、批次逐层等权汇总。失败、未定与不可比的批次保留在下表。工序图只描述端口关系，未核算实际物料分配。</p>
<h2>01　批次比较与待核事项</h2>
${table(['批号', '复试自', '活动', '实绩', '批值', '排除原因', '记录'], batches.map(b =>
    [b.id, b.repeatOf, b.activity, labels[b.outcome], b.value === null ? null : b.value + t.unit, explain(b.reasons) || '纳入', b.note]))}
<h2>02　路线与物料交接</h2>
${table(['工序', '操作', '端口 · 来自 · 物料', '输出'], steps.map(s =>
    [s.id, labels[s.operation], s.inputs.map(p => [p.port, p.from ?? '外部', p.material].join(' · ')).join('，'), s.output]))}
<h2>03　样品与分析</h2>
${table(['样品', '批次', '工序', '采样日', '分析编号'], samples.map(s =>
    [s.id, s.batch, s.step, s.on, values.get(s.id).join('、') || '无读数']))}
${table(['分析', '样品', '日期', '指标及基准', '方法', '原始值', '来源', '目标匹配'], measurements.map(m =>
    [m.id, m.sample, m.on, (m.analyte ?? '') + labels[m.metric] + ' · ' + labels[m.basis], m.method + ' v' + m.methodVersion,
      m.value + m.unit, m.source, explain(m.reasons) || (quantities.get(m.batch) === null ? '整批未纳入' : '纳入')]))}
<h2>04　活动与来源对照</h2>
${table(['活动', '视角', '日期', '工序或批次', '来源', '说明'], activities.map(a =>
    [a.id, labels[a.phase], a.on, a.batch ?? a.step, a.sources.join('、'), a.note]))}
${table(['来源', '定位', '用途', '有效期', '引用活动', '缺口'], sources.map(s =>
    [s.id + ' v' + s.version, s.locator, explain(s.uses), s.from + ' 至 ' + s.until, cite.get(s.id).join('、'),
      issues.get(s.id)?.join('、') ?? '—']))}
<footer>${snapshot ? '项目哈希 ' + esc(snapshot.hash) + '<br>' : ''}交接摘要 ${esc(report.digest)}<br>
规则 ${esc(report.policy)}　执行版本 ${esc(report.engine)}。本表仅整理研发材料。未执行中试设备、排程或合规联审，不授予试验或生产权限。</footer>
</main></body></html>`
}
