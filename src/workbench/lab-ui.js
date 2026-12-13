// SPDX-License-Identifier: Apache-2.0
const labOps = { reaction: '反应', isolation: '分离', purification: '纯化', blending: '混合', finishing: '后处理' }
const labMetrics = { yield: '收率', assay: '含量', impurity: '杂质' }
const labBases = { mass: '质量', area: '面积', molar: '摩尔', dry: '干基' }
const labReasons = {
  failed: '小试失败', inconclusive: '结果未定', source_gap: '来源有缺口', no_sample: '无样品记录',
  step_mismatch: '工序不同', no_measurement: '无分析值', metric_mismatch: '指标不同', method_mismatch: '方法不同',
  method_version_mismatch: '方法版本不同', basis_mismatch: '基准不同', unit_mismatch: '单位不同',
  analyte_mismatch: '分析对象不同'
}
const labSelection = {}
function clearLab(id = 'LAB1') {
  Object.assign(labSelection, { id, local: null, pending: null, error: '', step: null, batch: null, sample: null, filter: 'all' })
}
clearLab()

// Topological layers keep converging branches and split feeds visible. Each
// step is placed once even when several input ports use the same predecessor.
function labLayers(steps) {
  const layers = [], depth = new Map()
  while (depth.size < steps.length) {
    const layer = steps.filter(s => !depth.has(s.id) && s.inputs.every(i => !i.from || depth.has(i.from)))
    if (!layer.length) return null
    for (const s of layer) depth.set(s.id, layers.length)
    layers.push(layer)
  }
  return layers
}

// Validate the display contract and references. A local JSON file is never
// promoted to a verified snapshot, even if all fields parse successfully.
function isLabReport(v) {
  const { text, id, hash, positive, optional, choice, list, shape, flags, request, activity, source, project, gaps } = projectValidators()
  const decimal = s => text(s) && /^\d+(\.\d+)?$/.test(s)
  const reasons = list(choice(labReasons), 16)
  const named = v?.target && Object.hasOwn(v.target, 'analyte')
  const metric = { metric: choice(labMetrics), ...(named ? { analyte: id } : {}), method: id, methodVersion: positive,
    basis: choice(labBases), unit: s => ['%', 'ppm'].includes(s) }
  const step = shape({ id, operation: choice(labOps), output: id,
    inputs: list(shape({ port: id, material: id, from: optional(id) }), 16) })
  const batch = shape({ id, activity: id, startedOn: text, repeatOf: optional(id),
    outcome: s => ['observed', 'failed', 'inconclusive'].includes(s), note: text,
    sources: list(id, 128), on: text, value: optional(decimal), reasons })
  const sample = shape({ id, batch: id, step: id, on: text })
  const measurement = shape({ id, sample: id, on: text, ...metric, value: decimal, source: id, batch: id, step: id, reasons })
  const comparison = shape({ status: s => ['COMPARABLE', 'INSUFFICIENT'].includes(s),
    count: n => n === 0 || positive(n), min: optional(decimal), max: optional(decimal), mean: optional(decimal) })
  const handoff = shape({ status: s => ['COMPILED', 'GAPS'].includes(s), outputStep: id, material: id, pending: list(id, 128) })
  if (!shape({ contract: s => s === 'tsi.lab-handoff/1', policy: s => s === 'synthetic-lab/1', ...flags,
    project, request, engine: text, digest: hash, snapshot: optional(shape({ version: positive, hash })),
    steps: list(step, 32), target: shape({ step: id, ...metric }), batches: list(batch, 128),
    samples: list(sample, 512), measurements: list(measurement, 2048),
    activities: list(activity, 256), sources: list(source, 128), gaps, comparison, handoff })(v)) return false

  const { count, status, min, max, mean } = v.comparison
  if (v.project.id !== v.projectId || v.request.stage !== 'lab' || v.request.dossier !== null ||
      v.project.state !== 'active' || !v.steps.length || !labLayers(v.steps) ||
      count !== v.batches.filter(b => b.value !== null).length || (count >= 2) !== (status === 'COMPARABLE') ||
      ![min, max, mean].every(s => count >= 2 ? s !== null : s === null)) return false
  const index = rows => new Map(rows.map(row => [row.id, row]))
  const { steps, sources, activities, batches, samples } = Object.fromEntries(
    ['steps', 'sources', 'activities', 'batches', 'samples'].map(k => [k, index(v[k])]))
  const output = v.handoff.outputStep
  return [v.steps, v.sources, v.activities, v.batches, v.samples, v.measurements].every(rows => index(rows).size === rows.length) &&
    steps.has(v.target.step) && steps.get(output)?.output === v.handoff.material &&
    v.steps.every(s => s.inputs.length && s.inputs.every(i => !i.from || steps.get(i.from)?.output === i.material)) &&
    v.activities.every(a => a.sources.length && a.sources.every(ref => sources.has(ref))) &&
    v.gaps.every(g => activities.get(g.activity)?.sources.includes(g.source)) &&
    v.batches.every(b => {
      const a = activities.get(b.activity)
      return a?.phase === 'results' && a.batch === b.id && a.outcome === b.outcome && a.note === b.note &&
        a.on === b.on && b.sources.length === a.sources.length && a.sources.every(ref => b.sources.includes(ref)) &&
        (!b.repeatOf || (b.id !== b.repeatOf && batches.has(b.repeatOf)))
    }) && v.samples.every(s => batches.has(s.batch) && steps.has(s.step)) &&
    v.measurements.every(m => samples.get(m.sample)?.batch === m.batch && samples.get(m.sample).step === m.step &&
      batches.get(m.batch).sources.includes(m.source)) && v.handoff.pending.every(key => batches.has(key))
}

async function loadLab(file) {
  if (!file || state.page !== 'lab' || projectSelection.linked) return
  const pending = labSelection.pending = Symbol()
  try {
    if (!file.size || file.size > 4 * 1024 * 1024) throw new Error()
    const bytes = await file.arrayBuffer()
    if (pending !== labSelection.pending) return
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (!isLabReport(value)) throw new Error()
    clearLab()
    labSelection.local = value
  } catch {
    if (pending !== labSelection.pending) return
    labSelection.pending = null
    labSelection.error = '打开失败，仍显示原材料。请选择命令行导出的交接 JSON，文件不超过 4 MiB。'
  }
  render()
}

function labAction(action) {
  const [op, key] = action.split(':')
  if (projectSelection.linked && ['open','reset','case'].includes(op)) return
  const report = labSelection.local ?? labs[labSelection.id]
  if (op === 'open') return byId('lab-file').click()
  if (op === 'export') {
    const name = 'TSI-handoff-' + report.projectId + '-' + report.request.id + '.json'
    return saveRevisionFile(name, JSON.stringify(report), 'application/json')
  }
  const scroll = byId('lab-graph')
  const listTop = byId('lab-list')?.scrollTop
  const left = scroll?.scrollLeft, top = scroll?.scrollTop
  if (op === 'reset') clearLab()
  else if (op === 'case' && Object.hasOwn(labs, key)) clearLab(key)
  else if (op === 'step' && report.steps.some(s => s.id === key)) labSelection.step = key
  else if (op === 'batch' && report.batches.some(b => b.id === key)) {
    Object.assign(labSelection, { batch: key, sample: null })
  } else if (op === 'sample' && report.samples.some(s => s.id === key)) labSelection.sample = key
  else if (op === 'filter' && ['all', 'pending'].includes(key)) {
    Object.assign(labSelection, { filter: key, batch: null, sample: null })
  } else return
  render()
  const graph = byId('lab-graph')
  if (graph && !['case', 'reset'].includes(op)) {
    if (op !== 'filter' && listTop) byId('lab-list').scrollTop = listTop
    graph.scrollLeft = left
    graph.scrollTop = top
    if (op === 'step') graph.querySelector?.('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  const control = ['case', 'sample', 'step'].includes(op) ? byId('lab-' + op)
    : document.querySelector('button[data-act="lab/' + action + '"]')
  control?.focus?.({ preventScroll: true })
  if (op === 'batch') byId('lab-detail')?.scrollIntoView?.({ block: 'nearest' })
}

// The graph only uses labels and ports supplied in the handoff. All positions
// and path commands are generated here from bounded row and column numbers.
function labDiagram(steps, selected, target) {
  const layers = labLayers(steps)
  const rows = Math.max(...layers.map(group => group.length))
  const positions = new Map()
  layers.forEach((group, col) => group.forEach((s, i) => {
    const row = i + (rows - group.length) / 2
    positions.set(s.id, { col, x: 20 + col * 180, y: 26 + row * 86, u: 13 + row * 138, v: 14 + col * 96 })
  }))
  const width = layers.length * 180 - 12, height = rows * 86 + 26
  const mobileWidth = rows * 138 + 16, mobileHeight = layers.length * 96 - 6
  const nodes = [], edges = [], vertical = []
  for (const s of steps) {
    const { x, y, col, u, v } = positions.get(s.id)
    const active = selected === s.id
    nodes.push(`<button class="lab-node" data-act="lab/step:${esc(s.id)}" aria-pressed="${active}"
      style="--x:${x}px;--y:${y}px;--u:${u}px;--v:${v}px"><b>${esc(s.id)} · ${labOps[s.operation]}</b>
      <small>${s.id === target ? '比较点' : '产出'} ${esc(s.output)}</small></button>`)
    for (const from of new Set(s.inputs.map(i => i.from).filter(Boolean))) {
      const p = positions.get(from)
      const a = p.x + 128, b = p.y + 31, end = y + 31
      const d = p.col + 1 === col
        ? `M${a} ${b} C${a + 32} ${b} ${x - 32} ${end} ${x - 5} ${end}`
        : `M${a} ${b} H${a + 18} V12 H${x - 18} V${end} H${x - 5}`
      const color = active || from === selected ? '#087e71' : '#8fa6ae'
      const sx = p.u + 64, sy = p.v + 62, dx = u + 64
      const path = p.col + 1 === col
        ? `M${sx} ${sy} C${sx} ${sy + 18} ${dx} ${v - 20} ${dx} ${v - 5}`
        : `M${sx} ${sy} V${sy + 11} H6 V${v - 11} H${dx} V${v - 5}`
      vertical.push(`<path d="${path}" stroke="${color}" fill="none" stroke-width="1.8"/>
        <path d="M${dx} ${v}l-4 -7h8z" fill="${color}"/>`)
      edges.push(`<path d="${d}" stroke="${color}" fill="none" stroke-width="1.8"/>
        <path d="M${x} ${end}l-7 -4v8z" fill="${color}"/>`)
    }
  }
  return `<div class="dots" id="lab-graph"><div style="--w:${width}px;--h:${height}px;--mw:${mobileWidth}px;--mh:${mobileHeight}px">
    <svg aria-hidden="true" width="${width}" height="${height}">${edges.join('')}</svg>
    <svg aria-hidden="true" width="${mobileWidth}" height="${mobileHeight}">${vertical.join('')}</svg>${nodes.join('')}</div></div>`
}

function labRoute(r) {
  const s = r.steps.find(row => row.id === labSelection.step) ?? r.steps.find(row => row.id === r.target.step)
  const options = r.steps.map(row => `<option ${row === s ? 'selected' : ''} value="${esc(row.id)}">
    ${esc(row.id)} · ${labOps[row.operation]}</option>`).join('')
  const ports = s.inputs.map(i => `<span>${esc(i.from ?? '外部')} · ${esc(i.material)} → ${esc(i.port)}</span>`).join('')
  return `<section class="panel lab-route">${cap('工序与物料', `<div class="row"><small>${r.steps.length} 道工序</small>
    <select id="lab-step" aria-label="查看工序">${options}</select></div>`)}
    ${labDiagram(r.steps, s.id, r.target.step)}
    <div class="lab-inputs"><b>${esc(s.id)} 输入</b>${ports}<strong>产出 ${esc(s.output)}</strong></div></section>`
}

const labReasonList = row => row.reasons.map(code => labReasons[code]).join('、')
const labMetric = row => labMetrics[row.metric] + (row.analyte ? ' · ' + esc(row.analyte) : '')
const labMethod = row => esc(row.method) + ' v' + row.methodVersion + ' · ' + labBases[row.basis] + '基准'
const labValue = (value, unit) => value === null ? '—' : esc(value) + ' ' + esc(unit)

function labHandoff(r) {
  const { request: q, comparison: c, handoff: h, snapshot } = r
  const missing = h.status === 'GAPS'
  const pending = h.pending.length ? '未纳入批次 ' + esc(h.pending.join('、')) : '无排除批次'
  const gapNotes = r.gaps.slice(0, 40).map(g => `<p class="pending">${esc(g.activity)} · ${esc(g.source)} · ${projectReasons[g.reason]}</p>`)
  const notes = r.activities.filter(a => a.phase !== 'results')
  return `<section class="panel lab-handoff">${cap('研发交接', `<span class="badge ${missing ? 'pending' : 'good'}">${missing ? '有缺口' : '已汇编'}</span>`)}
    <div class="lab-brief">
      <div class="row"><b>${esc(h.outputStep)} → ${esc(h.material)}</b><small>目标规格 ${esc(q.spec)} · ${esc(q.scale.amount)} ${esc(q.scale.unit)}</small></div>
      <p class="hint">${esc(q.site)} / ${esc(q.line)}　${esc(q.start)} 至 ${esc(q.end)}</p>
      ${c.count < 2 ? '<p class="pending">同口径批次不足两批，无法比较。</p>' : ''}
      <p class="${h.pending.length ? 'pending' : 'hint'}">${pending}</p>
      ${gapNotes.length ? `<details><summary>${r.gaps.length} 项来源缺口</summary>${gapNotes.join('')}${projectGapLimit(r.gaps)}</details>` : ''}
      ${notes.length ? `<details><summary>设计与计划 · ${notes.length} 条</summary>${projectActivities({ activities: notes })}</details>` : ''}
      <details><summary>来源与用途 · ${r.sources.length} 份</summary>${projectSources(r)}</details>
      <details><summary>${snapshot ? '项目快照 V' + snapshot.version : '独立报告'} · 查看摘要</summary>
        ${kv('判定日', q.asOf)}${kv('规则版本', r.policy)}${kv('执行版本', r.engine)}
        ${snapshot ? kv('项目快照', snapshot.hash) : ''}${kv('交接摘要', r.digest)}</details>
    </div></section>`
}

function labComparison(r) {
  const { comparison: c, target: t } = r
  const stat = (label, value) => `<div><small>${label}</small><b>${value}</b></div>`
  return `<section class="lab-stats panel" aria-label="实验结果比较">
    <div><small>比较口径</small><b>${esc(t.step)} · ${labMetric(t)} (${esc(t.unit)})</b>
      <small>${labMethod(t)}</small></div>
    ${stat('纳入比较 / 小试批次', c.count + ' / ' + r.batches.length)}
    ${stat('样品 / 分析记录', r.samples.length + ' / ' + r.measurements.length)}
    ${stat('批次均值', labValue(c.mean, t.unit))}
    ${stat('批次范围', c.count < 2 ? '—' : esc(c.min) + ' – ' + labValue(c.max, t.unit))}
  </section>`
}

function labBatches(r, selection) {
  const rows = labSelection.filter === 'all' ? r.batches : r.batches.filter(b => r.handoff.pending.includes(b.id))
  const batch = rows.find(b => b.id === selection) ?? rows[0]
  const buttons = rows.map(b => {
    const status = b.value !== null ? 'good' : b.outcome === 'failed' ? 'bad' : 'pending'
    return `<button class="lab-row" data-act="lab/batch:${esc(b.id)}" aria-pressed="${b === batch}">
      <span><b>${esc(b.id)}</b><small>${b.repeatOf ? '复试自 ' + esc(b.repeatOf) : esc(b.on)}</small></span>
      <span class="${status}">${projectOutcomes[b.outcome]}</span>
      <b>${labValue(b.value, r.target.unit)}</b>
      <span class="${status}">${labReasonList(b) || '已纳入'}</span>${icon('next', 14)}</button>`
  }).join('')
  const filters = segment('lab', { 'filter:all': '全部', 'filter:pending': '未纳入 ' + r.handoff.pending.length },
    'filter:' + labSelection.filter)
  return `<section class="panel lab-batches">${cap('批次比较', filters)}
    <div class="lab-row lab-head"><span>批号</span><span>结果</span><span>批均值</span><span>比较说明</span></div>
    <div id="lab-list">${buttons || hint(rows.length === r.batches.length ? '此请求尚无小试记录。' : '没有未纳入的批次。')}</div>
    <p class="hint">同一样品先平均目标读数，再对有目标读数的样品等权计算批均值。每批只计一次。</p>
  </section>${labDetail(r, batch)}`
}

function labDetail(r, batch) {
  if (!batch) return `<section class="panel lab-empty">${cap('样品与分析')}${hint('当前列表没有可查看的批次。')}</section>`
  const samples = r.samples.filter(s => s.batch === batch.id)
  const sample = samples.find(s => s.id === labSelection.sample) ?? samples[0]
  const records = r.measurements.filter(m => m.sample === sample?.id)
  const sources = new Map(r.sources.map(s => [s.id, s]))
  const options = samples.map(s => `<option value="${esc(s.id)}" ${sample === s ? 'selected' : ''}>${esc(s.id)} · ${esc(s.step)}</option>`)
  const heading = sample ? `<select id="lab-sample" aria-label="选择样品">${options.join('')}</select>` : ''
  const readings = records.map(m => {
    const ref = sources.get(m.source)
    return `<article class="lab-reading">
      <div class="row"><b>${esc(m.id)} · ${labMetric(m)}　${labValue(m.value, m.unit)}</b><small>${esc(m.on)}</small></div>
      <p>${labMethod(m)}　${m.reasons.length ? `<span class="pending">${labReasonList(m)}</span>` : '符合目标口径'}</p>
      <small>${esc(ref.id)} v${ref.version} · ${esc(ref.locator)}</small></article>`
  })
  const sourceRows = batch.sources.map(key => sources.get(key))
  return `<section class="panel" id="lab-detail" aria-live="polite">${cap('样品与分析 · ' + esc(batch.id), heading)}
    <div class="lab-brief"><small>活动 ${esc(batch.activity)}　${esc(batch.startedOn)} 至 ${esc(batch.on)}</small>
      <p>${esc(batch.note)}</p>
      ${batch.reasons.length ? `<p class="pending">未纳入 · ${labReasonList(batch)}</p>` : ''}
      <details><summary>本批来源 · ${sourceRows.length} 份</summary>${projectSources({ sources: sourceRows, gaps: r.gaps.filter(g => g.activity === batch.activity) })}</details>
    </div>
    ${sample ? `<div class="lab-sample"><b>${esc(sample.id)} · 工序 ${esc(sample.step)}</b>
      <small>取样于 ${esc(sample.on)} · ${records.length} 条分析</small></div>
      <div class="lab-readings">${readings.join('') || hint('该样品暂无分析读数。')}</div>` : hint('该批次暂无样品记录。')}
  </section>`
}

function labPanel() {
  const { id, error, local, batch } = labSelection
  const r = local ?? labs[id]
  const q = r.request
  const cases = { LAB1: '分支汇合', LAB2: '同口径比较', LAB3: '批次不足' }
  const options = Object.keys(labs).map(key => `<option ${id === key ? 'selected' : ''} value="${key}">${key} · ${cases[key]}</option>`)
  return `<div class="scope"><div><div class="row">
      <button class="link" data-act="page/project">研发项目</button>${icon('next', 14)}<h1>小试比较与交接</h1></div>
      <p class="hint">${esc(r.projectId)} ${esc(r.project.name)}　请求 ${esc(q.id)}　路线 ${esc(q.route)} v${q.routeVersion} · 工艺 ${esc(q.process)} v${q.processVersion}</p></div>
    ${projectSelection.linked ? '' : `<div class="pj-upload"><div class="row">
      ${local ? '<button class="link" data-act="lab/reset">清除并返回示例</button>'
        : `<select id="lab-case" aria-label="公开小试示例">${options.join('')}</select>`}
      <button class="search" data-act="lab/open">${icon('project', 15)}打开交接材料</button>
      <input hidden type="file" accept=".json,application/json" id="lab-file"></div>
      <small>${local ? '本地材料' : '公开示例'} · 打开 CLI 交接 JSON 后离页清除</small></div>`}</div>
    ${error ? `<p class="bad" role="alert">${error}</p>` : ''}
    ${local && !projectSelection.linked ? '<p class="pj-warning">本地文件 · 未验证摘要和统计结果，请用 CLI 从原项目快照重新生成。</p>' : ''}
    ${labComparison(r)}<div class="lab-grid">${labRoute(r)}${labHandoff(r)}</div>
    <div class="lab-grid">${labBatches(r, batch)}</div>`
}
