// SPDX-License-Identifier: Apache-2.0
const pilotDomains = {
  handoff: '工艺交接', equipment: '设备适配', schedule: '资源排程',
  quality: '质量核对', compliance: '合规事项', supply: '供应与批次'
}
const pilotItems = { operator: '主体资格', installation: '设施条件', risk: '风险评估', discharge: '排放', offsiteWaste: '委外废物' }
const pilotApplies = { applies: '适用', not_applicable: '不适用', unknown: '待核' }
const pilotStates = { verified: '已核实', receipt: '仅回执', rejected: '已否决', withdrawn: '已撤回' }
const pilotSelection = {}
function clearPilot(id = 'PIL1') {
  Object.assign(pilotSelection, { id, local: null, pending: null, error: '', domain: 'all', filter: 'all', index: null })
}
clearPilot()

// The browser checks a local report's shape and references, never its
// provenance or the underlying engineering facts. Recompute via the CLI.
function pilotValidators() {
  const { text, id, optional, list, choice, shape } = projectValidators()
  const status = v => ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT'].includes(v)
  const check = shape({
    id: text, domain: choice(pilotDomains), step: optional(id), status: s => ['PASS','BLOCK','UNKNOWN','CONDITIONAL'].includes(s),
    reason: text, refs: list(text, 2048), owner: text, action: text
  })
  const domains = shape(Object.fromEntries(Object.keys(pilotDomains).map(key => [key, status])))
  return { status, domains, check }
}

function isPilotReport(v) {
  const { text, id, hash, positive, optional, list, choice, shape, flags, project, request } = projectValidators()
  const { status, domains, check } = pilotValidators()
  const count = n => n === 0 || positive(n)
  const decimal = v => text(v) && /^\d+(\.\d+)?$/.test(v)
  const comparison = shape({ status: s => ['COMPARABLE','INSUFFICIENT'].includes(s), count,
    min: optional(decimal), max: optional(decimal), mean: optional(decimal) })
  const lab = shape({ version: positive, hash, digest: hash, requestId: id, site: id, line: id,
    outputStep: id, material: id, comparison, pending: list(id, 128) })
  const mapping = shape({ id, labStep: id, asset: id, ports: list(shape({ use: id, port: id, material: id }), 128) })
  const named = v?.quality && Object.hasOwn(v.quality, 'analyte')
  const quality = shape({ ref: id, scope: hash, step: id, metric: choice(labMetrics), method: id,
    methodVersion: positive, ...(named ? { analyte: id } : {}), basis: choice(labBases),
    unit: s => s === '%' || s === 'ppm', min: decimal, max: decimal })
  const slot = { start: positive, end: positive, load: positive }
  const plan = shape({ ref: id, scope: hash, state: s => ['verified', 'withdrawn', 'rejected'].includes(s), slots: positive, capacity: positive,
    tasks: list(shape({ event: id, asset: id, ...slot }), 32),
    reservations: list(shape({ ref: id, ...slot }), 128) })
  const compliance = shape({ ref: id, scope: hash, item: choice(pilotItems),
    applicability: choice(pilotApplies), state: choice(pilotStates), from: text, until: text })
  if (!shape({ contract: s => s === 'tsi.pilot-review/1', policy: s => s === 'synthetic-pilot-review/1',
    engine: text, ...flags, project, request, status, domains, findings: list(check, 8192), digest: hash,
    snapshot: optional(shape({ version: positive, hash })), scope: hash, lab, dossier: shape({ id, version: positive, hash, status }),
    mapping: list(mapping, 32), quality: optional(quality), plan: optional(plan), compliance: list(compliance, 64) })(v)) return false
  const ref = v.request.dossier
  const c = v.lab.comparison
  return v.project.id === v.projectId && v.project.state === 'active' && v.request.stage === 'pilot' &&
    ref !== null && ['id','version','hash'].every(k => ref[k] === v.dossier[k]) && v.lab.requestId !== v.request.id &&
    v.findings.length > 0 && (c.status === 'COMPARABLE') === (c.count >= 2) &&
    [c.min, c.max, c.mean].every(n => c.count >= 2 ? n !== null : n === null)
}

function loadPilot(file) {
  return loadReviewFile(file, 'pilot', pilotSelection, isPilotReport, clearPilot, '联审')
}

async function loadReviewFile(file, page, view, validate, clear, label) {
  if (!file || state.page !== page || projectSelection.linked) return
  const pending = view.pending = Symbol()
  try {
    if (!file.size || file.size > 4 * 1024 * 1024) throw new Error()
    const bytes = await file.arrayBuffer()
    if (pending !== view.pending) return
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (!validate(value)) throw new Error()
    clear()
    view.local = value
  } catch {
    if (pending !== view.pending) return
    view.pending = null
    view.error = '打开失败，仍显示原报告。请选择命令行导出的' + label + ' JSON，文件不超过 4 MiB。'
  }
  render()
}

function pilotAction(action) {
  const [op, key] = action.split(':')
  if (projectSelection.linked && ['open','reset','case'].includes(op)) return
  const report = pilotSelection.local ?? pilots[pilotSelection.id]
  if (op === 'open') return byId('pilot-file').click()
  if (op === 'export') {
    const name = 'TSI-pilot-' + report.projectId + '-' + report.request.id + '.json'
    return saveRevisionFile(name, JSON.stringify(report), 'application/json')
  }
  const top = byId('pilot-list')?.scrollTop
  if (op === 'reset') clearPilot()
  else if (op === 'case' && Object.hasOwn(pilots, key)) clearPilot(key)
  else if (op === 'domain' && (key === 'all' || Object.hasOwn(pilotDomains, key))) {
    Object.assign(pilotSelection, { domain: key, filter: 'all', index: null })
  } else if (op === 'filter' && ['all', 'pending', 'blocks'].includes(key)) {
    Object.assign(pilotSelection, { filter: key, index: null })
  } else if (op === 'row' && /^\d+$/.test(key) && report.findings[Number(key)]) {
    pilotSelection.index = Number(key)
  } else return
  render()
  if (top && op === 'row') byId('pilot-list').scrollTop = top
  const current = op === 'case' || op === 'reset' ? byId('pilot-case') :
    document.querySelector('button[data-act="pilot/' + action + '"]')
  current?.focus?.({ preventScroll: true })
  if (op === 'row') byId('pilot-detail')?.scrollIntoView?.({ block: 'nearest' })
}

function pilotOverview(r) {
  const { request: q, lab, dossier: d, snapshot } = r
  const { comparison: c } = lab
  return `<section class="panel pilot-overview">
    <div class="pilot-path">
      <div><small>小试快照 V${lab.version} · ${esc(lab.requestId)}</small>
        <strong>${esc(lab.site)} / ${esc(lab.line)}　·　${esc(lab.outputStep)} → ${esc(lab.material)}</strong>
        <p>纳入 ${c.count} 批 · ${lab.pending.length} 批未纳入${c.count < 2 ? ' · 数量不足' : ''}</p></div>
      ${icon('arrow', 21)}
      <div><small>中试请求 ${esc(q.id)} · ${esc(q.spec)}</small>
        <strong>${esc(q.site)} / ${esc(q.line)}　·　${esc(q.scale.amount)} ${esc(q.scale.unit)}</strong>
        <p>${esc(q.start)} 至 ${esc(q.end)}</p></div>
      ${icon('arrow', 21)}
      <div><small>工程档案 ${esc(d.id)} · V${d.version}</small>
        <strong>档案检查 · ${labels[d.status]}</strong>
        <p>映射 ${r.mapping.length} 道工序　·　判定日 ${esc(q.asOf)}</p></div>
    </div>
    <details class="pj-audit"><summary>${snapshot ? '项目快照 V' + snapshot.version : '独立报告'} · 范围与版本摘要</summary>
      ${kv('主体 / 操作方', r.project.owner + ' / ' + q.operator)}${kv('受托方', q.contractor ?? '—')}
      ${kv('规则及执行版本', r.policy + ' · ' + r.engine)}${kv('小试快照', lab.hash)}${kv('小试交接', lab.digest)}
      ${lab.pending.length ? kv('未纳入批次', lab.pending.join('、')) : ''}
      ${kv('工程档案', d.hash)}${kv('联审范围', r.scope)}
      ${snapshot ? kv('项目快照', snapshot.hash) : ''}${kv('联审报告', r.digest)}
    </details>
  </section>`
}

const pilotSeverity = { BLOCK: 0, UNKNOWN: 1, CONDITIONAL: 2, PASS: 3 }
function pilotDomainBar(r) {
  return `<section class="pilot-domains" aria-label="按领域查看检查">
    ${Object.entries({ all: '全部领域', ...pilotDomains }).map(([key, label]) => {
      const rows = key === 'all' ? r.findings : r.findings.filter(f => f.domain === key)
      const pass = rows.filter(f => f.status === 'PASS').length
      const blocked = rows.filter(f => f.status === 'BLOCK').length
      const open = rows.length - pass - blocked
      return `<button class="panel" data-act="pilot/domain:${key}" aria-pressed="${pilotSelection.domain === key}">
        <strong>${label}</strong>
        <span class="pilot-track" aria-hidden="true">
          <i style="flex:${pass}"></i><i style="flex:${open}"></i><i style="flex:${blocked}"></i>
        </span>
        <small>${pass}/${rows.length} 已覆盖</small>
        <span class="${tone(r.domains[key] ?? r.status)}">${labels[r.domains[key] ?? r.status]}</span>
      </button>`
    }).join('')}</section>`
}

function pilotReason(f) {
  return esc(Object.hasOwn(pilotReasons, f.reason) ? pilotReasons[f.reason] : f.reason)
}

function pilotSubject(f) {
  const ref = f.id.split('.').at(-1)
  const part = /^[A-Z]{1,4}[0-9]{1,8}$/.test(ref) ? ref :
    f.domain === 'compliance' && Object.hasOwn(pilotItems, ref) ? pilotItems[ref] :
    f.id === 'handoff.version' ? '版本' : f.id === 'handoff.lab' ? '小试交接' : null
  const label = [...new Set([f.step, part].filter(Boolean))].join(' / ')
  return esc(label || '整体')
}

function pilotMapping(r, f) {
  const rows = r.mapping.map(m => {
    const ports = m.ports.map(p => esc(p.material) + ' · ' + esc(p.port) + ' → ' + esc(p.use))
    const focus = f.step === m.id || f.step === m.labStep
    return `<article class="${focus ? 'pilot-focus' : ''}"><b>${esc(m.labStep)} → ${esc(m.id)}</b>　设备 ${esc(m.asset)}
      <small>${ports.join('　/　') || '无投料口映射'}</small></article>`
  })
  return `<h3>小试工序 → 档案工序</h3><div class="pilot-records">${rows.join('') || '无工序映射'}</div>`
}

function pilotScope(r, item) {
  return item.scope === r.scope ? '范围一致' : '<span class="pending">范围不一致</span>'
}

function pilotPlan(r) {
  const p = r.plan
  if (!p) return '<p class="pending">未提供排程记录。</p>'
  const row = task => {
    const left = Math.min(100, (task.start - 1) / p.slots * 100)
    const width = Math.max(0, Math.min(100 - left, (task.end - task.start + 1) / p.slots * 100))
    const title = task.event ? task.event + ' / ' + task.asset : '预留 ' + task.ref
    return `<article><div class="row"><b>${esc(title)}</b><small>时隙 ${task.start}–${task.end} · 负荷 ${task.load}</small></div>
      <span class="pilot-track" aria-hidden="true"><i class="${task.event ? 'task' : 'reserve'}" style="margin-left:${left}%;width:${width}%"></i></span></article>`
  }
  const bars = [...p.tasks, ...p.reservations].map(row)
  return `<h3>排程 ${esc(p.ref)} · ${pilotStates[p.state]} · ${pilotScope(r, p)}</h3>
    <p class="hint">共 ${p.slots} 个时隙，含起止时隙。共享容量 ${p.capacity}。</p>
    <div class="pilot-records">${bars.join('') || '无任务或预留记录'}</div>`
}

function pilotQuality(r) {
  const q = r.quality, c = r.lab.comparison
  return `<h3>小试比较 · 纳入 ${c.count} 批</h3>
    <p>${c.count < 2 ? '批次不足，无法比较' : `范围 ${esc(c.min)} – ${esc(c.max)}　均值 ${esc(c.mean)}`}（口径见小试交接）</p>
    ${q ? `<h3>质量要求 ${esc(q.ref)} · ${pilotScope(r, q)}</h3>
      <p>${esc(q.step)} · ${labMetric(q)}　${esc(q.min)} – ${esc(q.max)} ${esc(q.unit)}</p>
      <small>${labMethod(q)}</small>` : '<p class="pending">未提供质量要求。</p>'}`
}

function pilotCompliance(r) {
  const rows = Object.entries(pilotItems).map(([key, label]) => {
    const records = r.compliance.filter(c => c.item === key)
    if (!records.length) return `<article>${label}　<span class="pending">无记录</span></article>`
    return records.map(c => `<article><b>${label} · ${esc(c.ref)}</b>　${pilotApplies[c.applicability]} · ${pilotStates[c.state]}
      <small>${esc(c.from)} 至 ${esc(c.until)}　${pilotScope(r, c)}</small></article>`).join('')
  })
  return `<h3>合规事项与有效期</h3><div class="pilot-records">${rows.join('')}</div>`
}

function pilotDetail(r, f) {
  if (!f) return `<section class="panel">${cap('证据与缺口')}${hint('当前筛选没有检查项。')}</section>`
  const context = { quality: pilotQuality, schedule: pilotPlan, compliance: pilotCompliance }[f.domain] ?? pilotMapping
  return `<section class="panel" id="pilot-detail" aria-live="polite">
    ${cap('证据与缺口 · ' + pilotDomains[f.domain], badge(f.status))}
    <div class="pilot-evidence">
      <strong>${pilotReason(f)}</strong>
      <p>${esc(f.owner)}　·　${esc(f.action)}</p>
      <small>${esc(f.id)}　${esc(f.reason)}</small>
      ${kv('证据引用', f.refs.join('、') || '未提供引用')}
      ${context(r, f)}
    </div></section>`
}

function pilotFindings(r) {
  const { domain, filter, index } = pilotSelection
  const rows = r.findings.map((f, i) => ({ f, i })).filter(({ f }) => domain === 'all' || f.domain === domain)
  const open = rows.filter(({ f }) => f.status !== 'PASS')
  const blocks = open.filter(({ f }) => f.status === 'BLOCK')
  const buttons = segment('pilot', { 'filter:all': '全部 ' + rows.length, 'filter:pending': '未解决 ' + open.length,
    'filter:blocks': '冲突 ' + blocks.length }, 'filter:' + filter)
  const visible = { all: rows, pending: open, blocks }[filter].sort((a, b) => pilotSeverity[a.f.status] - pilotSeverity[b.f.status])
  const selected = visible.find(row => row.i === index) ?? visible[0]
  const list = visible.map(({ f, i }) => `<button data-act="pilot/row:${i}" aria-pressed="${i === selected.i}">
    <span><small>${pilotDomains[f.domain]} · ${pilotSubject(f)} · ${esc(f.owner)}</small>
      <b>${pilotReason(f)}</b></span>${badge(f.status)}${icon('next', 14)}</button>`)
  return `<div class="pilot-grid"><section class="panel">${cap('逐项检查', buttons)}
    <div id="pilot-list">${list.join('') || hint('没有匹配的检查项，切换筛选以查看其他结果。')}</div>
  </section>${pilotDetail(r, selected?.f)}</div>`
}

function pilotPanel() {
  const { id, local, error } = pilotSelection
  const r = local ?? pilots[id], q = r.request
  const cases = { PIL1: '资料齐备', PIL2: '换线缺证', PIL3: '复合冲突' }
  const options = Object.keys(pilots).map(k => `<option ${id === k ? 'selected' : ''} value="${k}">${k} · ${cases[k]}</option>`)
  return `<div class="scope"><div><div class="row">
      <button class="link" data-act="page/project">研发项目</button>${icon('next', 14)}<h1>中试工程联审</h1>${badge(r.status)}</div>
      <p class="hint">${esc(r.projectId)} ${esc(r.project.name)}　路线 ${esc(q.route)} v${q.routeVersion} · 工艺 ${esc(q.process)} v${q.processVersion}</p></div>
    ${projectSelection.linked ? '' : `<div class="pj-upload"><div class="row">
      <button class="search" data-act="page/impact">${icon('versions', 15)}变更影响分析</button>
      ${local ? '<button class="link" data-act="pilot/reset">清除并返回示例</button>'
        : `<select id="pilot-case" aria-label="公开联审示例">${options.join('')}</select>`}
      <button class="search" data-act="pilot/open">${icon('project', 15)}打开联审报告</button>
      <input hidden id="pilot-file" type="file" accept=".json,application/json"></div>
      <small>${local ? '本地文件' : '公开示例'} · CLI 联审 JSON 仅读取，不上传，离页清除</small></div>`}</div>
    ${error ? `<p role="alert" class="bad">${error}</p>` : ''}
    ${local && !projectSelection.linked ? '<p class="pj-warning">本地文件 · 未验证摘要、证据和结论，请用 CLI 从原项目快照重新生成。</p>' : ''}
    ${pilotOverview(r)}${pilotDomainBar(r)}${pilotFindings(r)}`
}
