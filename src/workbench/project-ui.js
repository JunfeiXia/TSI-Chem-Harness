// SPDX-License-Identifier: Apache-2.0
const projectStates = { active: '进行中', paused: '已暂停', archived: '已归档' }
const projectStages = { route: '路线选择', lab: '小试', pilot: '中试', industrial: '工业化试验', transfer: '技术移交', change: '变更' }
const projectPhases = { design: '设计', plan: '计划', results: '结果' }
const projectOutcomes = { hypothesis: '假设', planned: '拟执行', observed: '已观察', failed: '失败', inconclusive: '未定' }
const projectKinds = { literature: '文献', experiment: '试验', equipment: '设备', material: '原料', quality: '质量', compliance: '合规', process: '工艺' }
const projectReasons = { withdrawn: '已撤回', out_of_window: '不在有效期内', use_not_allowed: '用途不符' }
const projectSelection = { local: null, current: null, base: null, error: '', pending: null, linked: false }

// Only inspect the view envelope and fields needed for local display. The CLI
// verifies original records and hashes. This reader has no project store access.
function projectValidators() {
  const text = v => typeof v === 'string' && v.length > 0 && v.length <= 256 &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v)
  const id = v => text(v) && /^[A-Z]{1,4}[0-9]{1,8}$/.test(v)
  const hash = v => text(v) && /^[0-9a-f]{64}$/.test(v)
  const positive = v => Number.isSafeInteger(v) && v > 0
  const optional = check => v => v === null || check(v)
  const choice = names => v => text(v) && Object.hasOwn(names, v)
  const list = (check, max) => v => Array.isArray(v) && v.length <= max && v.every(check)
  const shape = fields => v => v && typeof v === 'object' && !Array.isArray(v) &&
    Object.keys(v).length === Object.keys(fields).length &&
    Object.entries(fields).every(([key, check]) => Object.hasOwn(v, key) && check(v[key]))
  const flags = {
    projectId: id, synthetic: v => v === true, authorized: v => v === false,
    humanEvaluation: v => v === null, simulatedReview: v => v === null
  }
  const request = shape({
    id, stage: choice(projectStages), operator: id, contractor: optional(id), asOf: text, spec: id,
    scale: shape({ amount: text, unit: text }), route: id, routeVersion: positive, process: id, processVersion: positive,
    site: id, line: id, start: text, end: text, dossier: optional(shape({ id, version: positive, hash }))
  })
  const activity = shape({
    id, phase: choice(projectPhases), on: text, step: optional(id), batch: optional(id),
    outcome: choice(projectOutcomes), note: text, sources: list(id, 128)
  })
  const source = shape({
    id, version: positive, kind: choice(projectKinds), locator: text, digest: hash,
    uses: list(choice(projectPhases), 3), from: text, until: text, withdrawnOn: optional(text)
  })
  const project = shape({ id, name: text, owner: id, product: id, purpose: text, state: choice(projectStates) })
  const gaps = list(shape({ activity: id, source: id, reason: choice(projectReasons) }), 256 * 128 * 3)
  return { text, id, hash, positive, optional, choice, list, shape, flags, request, activity, source, project, gaps }
}

function isProjectView(view) {
  const { text, hash, positive, optional, list, shape, flags, request, activity, source, project, gaps } = projectValidators()
  const snapshot = shape({
    contract: v => v === 'tsi.project-summary/1', ...flags, version: positive, hash, parent: optional(hash),
    digest: hash, recordedAt: text, engine: text, policy: text, request: optional(request),
    project,
    activities: list(activity, 256), sources: list(source, 128), changes: list(text, 1024),
    dossierStatus: v => v === null || ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT'].includes(v),
    gaps
  })
  if (!shape({ contract: v => v === 'tsi.project-view/1', ...flags, snapshots: list(snapshot, 1000) })(view)) return false
  return view.snapshots.length > 0 && view.snapshots.every((s, i, all) => {
    const refs = new Set(s.sources.map(item => item.id))
    const acts = new Map(s.activities.map(item => [item.id, item.sources]))
    return s.version === i + 1 && s.parent === (all[i - 1]?.hash ?? null) && s.projectId === view.projectId &&
      s.project.id === view.projectId && (!!s.request?.dossier === !!s.dossierStatus) &&
      (s.request ? s.project.state === 'active' : !refs.size && !acts.size) &&
      refs.size === s.sources.length && acts.size === s.activities.length &&
      s.activities.every(item => item.sources.length && item.sources.every(ref => refs.has(ref)) &&
        (item.phase === 'results' ? item.batch && ['observed', 'failed', 'inconclusive'].includes(item.outcome) :
          !item.batch && item.outcome === (item.phase === 'design' ? 'hypothesis' : 'planned'))) &&
      s.gaps.every(g => acts.get(g.activity)?.includes(g.source))
  })
}

function clearProject() {
  Object.assign(projectSelection, { local: null, current: null, base: null, error: '', pending: null, linked: false })
}

// The project view omits raw records. It can anchor references in this set
// but cannot authenticate a project history or replace CLI replay.
function reportsCorrespond(view, lab, pilot, impact) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const snapshot = ref => {
    const s = ref && view.snapshots[ref.version - 1]
    return s && s.hash === ref.hash ? s : null
  }
  const matches = (s, report) => s && report.projectId === view.projectId &&
    s.engine === report.engine && same(s.project, report.project) && same(s.request, report.request)
  const labVersion = snapshot(lab.snapshot)
  const pilotVersion = snapshot(pilot.snapshot)
  if (!matches(labVersion, lab) || !matches(pilotVersion, pilot) ||
      !['activities', 'sources', 'gaps'].every(k => same(labVersion[k], lab[k])) ||
      pilotVersion.dossierStatus !== pilot.dossier.status) return false
  const handoff = pilot.lab
  if (snapshot(handoff) !== labVersion || handoff.digest !== lab.digest || handoff.requestId !== lab.request.id ||
      handoff.site !== lab.request.site || handoff.line !== lab.request.line ||
      !same(handoff.comparison, lab.comparison) ||
      !['outputStep','material','pending'].every(k => same(handoff[k], lab.handoff[k]))) return false
  const endpoint = side => {
    const s = snapshot(side), source = snapshot(side.lab)
    return s?.policy === 'synthetic-project/3' && s.request?.stage === 'pilot' &&
      source?.policy === 'synthetic-project/2' && source.request?.stage === 'lab' && source.version < s.version &&
      s.request.id === side.requestId && s.request.site === side.site && s.request.line === side.line &&
      same(s.request.dossier, side.dossier)
  }
  const { before, after } = impact
  if (impact.projectId !== view.projectId || !endpoint(before) || !endpoint(after) ||
      snapshot(after) !== pilotVersion || snapshot(after.lab) !== labVersion ||
      after.digest !== pilot.digest || after.status !== pilot.status || !same(after.domains, pilot.domains)) return false
  const current = new Map(pilot.findings.map(f => [f.id, f]))
  for (const { after: f } of impact.checks) {
    if (f && (!same(current.get(f.id), f) || !current.delete(f.id))) return false
  }
  return !current.size && pilot.findings.length === impact.checks.filter(c => c.after).length
}

async function reportDigestMatches(report) {
  // The CLI appends the snapshot envelope after hashing the serialized body.
  const { digest, snapshot, ...body } = report
  const bytes = new TextEncoder().encode(JSON.stringify(body))
  const result = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(result)].map(n => n.toString(16).padStart(2, '0')).join('') === digest
}

async function loadLinkedReports(files) {
  if (!files?.length || state.page !== 'project' || projectSelection.linked) return
  const pending = projectSelection.pending = Symbol()
  const formats = new Map([
    ['tsi.project-view/1', ['project', isProjectView]], ['tsi.lab-handoff/1', ['lab', isLabReport]],
    ['tsi.pilot-review/1', ['pilot', isPilotReport]], ['tsi.pilot-impact/1', ['impact', isImpactReport]]
  ])
  const records = {}
  let problem = '请同时选择项目视图、小试交接、中试联审、变更影响四份 JSON，每份不超过 4 MiB。'
  try {
    if (files.length !== 4 || Array.from(files).some(f => !f.size || f.size > 4 * 1024 * 1024)) throw new Error()
    for (const file of Array.from(files)) {
      problem = '文件无法读取或格式重复。请使用 reports 命令一次导出的四份 JSON。'
      const bytes = await file.arrayBuffer()
      if (projectSelection.pending !== pending) return
      const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      const [key, validate] = formats.get(data?.contract) ?? []
      if (!key || records[key] || !validate(data)) throw new Error()
      records[key] = data
    }
    const { project, lab, pilot, impact } = records
    problem = '项目、版本或交接引用不一致。请核对影响报告的目标版本和该版联审所引的小试快照。'
    if (!reportsCorrespond(project, lab, pilot, impact)) throw new Error()
    problem = '浏览器不支持本地摘要核对。请使用本机工作台或单独打开各份报告。'
    if (!globalThis.crypto?.subtle) throw new Error()
    problem = '报告正文与摘要不符。请从原项目库重新导出未经编辑的 JSON。'
    const checks = await Promise.all([lab, pilot, impact].map(reportDigestMatches))
    if (projectSelection.pending !== pending) return
    if (!checks.every(Boolean)) throw new Error()
    clearProjectReports()
    Object.assign(projectSelection, { linked: true, local: project,
      current: impact.after.version - 1, base: impact.before.version - 1 })
    labSelection.local = lab
    pilotSelection.local = pilot
    impactSelection.local = impact
  } catch {
    if (projectSelection.pending !== pending) return
    projectSelection.pending = null
    projectSelection.error = '关联失败，仍显示原视图。' + problem
  }
  render()
}

function clearProjectReports() {
  clearProject()
  clearLab()
  clearPilot()
  clearImpact()
}

function linkedGuide(s, prev) {
  const pilotPair = [prev, s].every(item => item?.policy === 'synthetic-project/3')
  const pair = pilotPair ? esc(s.projectId) + ' ' + prev.version + ' ' + s.version : 'PROJECT_ID FROM TO'
  return `<section class="panel pj-link">
    <div><b>按版本关联四份报告</b>
      <p>选择同一次导出的项目视图、小试交接、中试联审和变更影响 JSON。每份最多 4 MiB。</p>
      <details><summary>如何导出</summary>
        <p>将 STORE 换成项目库路径，NEW_DIR 换成新目录。${pilotPair ? '已填入当前基准和目标版本。' :
          '填写项目编号和由早到晚的两个中试版本号。'}联审取目标版，小试取该版引用的快照。</p>
        <code>npm run project -- reports STORE ${pair} NEW_DIR</code>
      </details></div>
    <button class="search" data-act="project/link">${icon('versions', 15)}关联四份报告</button>
    <input hidden multiple type="file" accept=".json,application/json" id="project-reports">
  </section>`
}

function linkedBar() {
  const { before, after, projectId } = impactSelection.local
  const tabs = { project: ['项目视图', 'V' + after.version], lab: ['小试交接', 'V' + after.lab.version],
    pilot: ['中试联审', 'V' + after.version], impact: ['变更影响', 'V' + before.version + ' → V' + after.version] }
  return `<div class="wrap"><section class="panel pj-linked">
    <div class="row"><strong>${esc(projectId)} · 本地关联</strong>
      <button class="link" data-act="project/unlink">${icon('close', 14)}清除整组</button></div>
    <div class="pj-tabs">${Object.entries(tabs).map(([key, [name, version]]) =>
      `<button data-act="page/${key}" aria-pressed="${state.page === key}">${name}<b>${version}</b></button>`).join('')}</div>
    <p>三份报告正文摘要与版本引用一致。未验证项目视图、外层快照和原始记录。只读、不上传，离开研发项目清除整组。</p>
  </section></div>`
}

async function loadProject(file) {
  if (!file || state.page !== 'project' || projectSelection.linked) return
  const pending = projectSelection.pending = Symbol()
  let result
  try {
    if (!file.size || file.size > 4 * 1024 * 1024) throw new Error()
    const bytes = await file.arrayBuffer()
    if (pending !== projectSelection.pending) return
    result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (!isProjectView(result)) throw new Error()
    clearProject()
    projectSelection.local = result
  } catch {
    if (pending !== projectSelection.pending) return
    projectSelection.pending = null
    projectSelection.error = '打开失败，仍显示原视图。请选择 CLI 导出的项目视图 JSON，最多 4 MiB、1000 版。'
  }
  render()
}

function projectAction(action) {
  if (action === 'unlink') {
    clearProjectReports()
    state.page = 'project'
    return render()
  }
  if (projectSelection.linked && action !== 'export') return
  if (action === 'link') return byId('project-reports').click()
  if (action === 'open') return byId('project-file').click()
  if (action === 'reset') { clearProject(); render() }
  if (action === 'export') {
    const view = projectSelection.local ?? project
    saveRevisionFile('TSI-project-' + view.projectId + '.json', JSON.stringify(view), 'application/json')
  }
}

function projectSelect(id, value) {
  if (projectSelection.linked) return
  const { snapshots } = projectSelection.local ?? project
  const index = Number(value)
  if (!Number.isInteger(index) || !snapshots[index]) return
  if (id === 'project-version') {
    projectSelection.current = index
    projectSelection.base = index - 1
  } else if (index < (projectSelection.current ?? snapshots.length - 1)) {
    projectSelection.base = index
  }
  render()
  byId(id)?.focus?.({ preventScroll: true })
}

function projectFields({ project: p, request: r, dossierStatus }) {
  const version = (id, v) => id + ' · v' + v
  return {
    项目名: p.name, 主体: p.owner, 产品: p.product, 用途: p.purpose, 项目状态: projectStates[p.state],
    ...(r && {
      请求: r.id, 阶段: projectStages[r.stage], 操作方: r.operator, 受托方: r.contractor, 基准日: r.asOf,
      规格: r.spec, 规模: r.scale.amount + ' ' + r.scale.unit, 路线: version(r.route, r.routeVersion),
      工艺: version(r.process, r.processVersion), 场地: r.site, 产线: r.line,
      起始日: r.start, 截止日: r.end, 档案: r.dossier && version(r.dossier.id, r.dossier.version),
      档案摘要: r.dossier?.hash, 档案状态: labels[dossierStatus]
    })
  }
}

function projectDiff(before, after) {
  const a = projectFields(before)
  const b = projectFields(after)
  const changes = []
  let count = 0
  const row = (label, left, right) => {
    // A large export can contain thousands of source-use exceptions.
    if (++count <= 40) changes.push(`<div><small>${esc(label)}</small><span>${esc(left ?? '—')}</span>
      ${icon('arrow', 14)}<strong>${esc(right ?? '—')}</strong></div>`)
  }
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[key] === b[key]) continue
    if (key === '档案摘要') row('档案哈希前缀', a[key]?.slice(0, 10), b[key]?.slice(0, 10))
    else row(key, a[key], b[key])
  }
  const lab = [before, after].some(s => s.policy === 'synthetic-project/2')
  const pilot = [before, after].some(s => s.policy === 'synthetic-project/3')
  if ((lab || pilot) && after.version === before.version + 1) {
    const sections = { lab: '小试记录', 'lab.steps': '路线工序', 'lab.target': '比较口径',
      'lab.batches': '小试批次', 'lab.samples': '样品', 'lab.measurements': '分析记录',
      pilot: '中试联审', 'pilot.lab': '小试快照', 'pilot.mapping': '工序映射',
      'pilot.quality': '中试质量要求', 'pilot.plan': '中试排程', 'pilot.compliance': '中试合规依据' }
    for (const key of after.changes) {
      if (Object.hasOwn(sections, key)) row(sections[key], 'V' + before.version, 'V' + after.version + ' 有变化')
    }
  }
  for (const [key, label] of [['activities', '活动'], ['sources', '来源']]) {
    const left = new Map(before[key].map(item => [item.id, item]))
    const right = new Map(after[key].map(item => [item.id, item]))
    const describe = item => item && (key === 'activities' ? projectOutcomes[item.outcome] :
      'v' + item.version + (item.withdrawnOn ? ' · 撤回于 ' + item.withdrawnOn : ''))
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      const l = left.get(id), r = right.get(id)
      if (JSON.stringify(l) === JSON.stringify(r)) continue
      const changed = describe(l) === describe(r)
      row(label + ' ' + id, describe(l), changed ? '内容变更' : describe(r))
    }
  }
  const issues = s => new Set(s.gaps.map(g => g.activity + ' / ' + g.source + ' · ' + projectReasons[g.reason]))
  const old = issues(before), current = issues(after)
  for (const g of old) if (!current.has(g)) row('来源问题', g, null)
  for (const g of current) if (!old.has(g)) row('来源问题', null, g)
  if (!changes.length && !lab && !pilot) return hint('项目、请求、活动和来源相同。')
  const more = lab || pilot ? hint(`摘要不含${pilot ? '中试联审' : '小试'}明细。核对两版请运行 <code>npm run project -- diff STORE ${esc(after.projectId)} ${before.version} ${after.version}</code>`) : ''
  const impact = !projectSelection.linked && [before, after].every(s => s.policy === 'synthetic-project/3') ?
    hint(`从「中试工程联审 → 变更影响分析」打开以下命令导出的报告。<br>
      <code>npm run project -- impact STORE ${esc(after.projectId)} ${before.version} ${after.version} impact.json</code>`) : ''
  return `<div class="pj-diff">${changes.join('')}</div>` + more + impact +
    (count > changes.length ? hint(`仅展示前 ${changes.length} 项，共 ${count} 项变化。请导出视图查看完整记录。`) : '')
}

function projectActivities(s) {
  return s.activities.map(a => {
    const outcome = a.outcome === 'failed' ? 'bad' : a.outcome === 'inconclusive' ? 'pending' : ''
    const details = [a.id, a.step && '工序 ' + a.step, a.batch && '批次 ' + a.batch].filter(Boolean)
    return `<article class="pj-entry"><div class="row"><span class="tag">${projectPhases[a.phase]}</span>
      <strong class="${outcome}">${projectOutcomes[a.outcome]}</strong><small>${esc(a.on)}</small></div>
      <p>${esc(a.note)}</p><small>${esc(details.join(' · '))}　来源 ${esc(a.sources.join('、') || '—')}</small></article>`
  }).join('') || hint('本版没有研发活动。')
}

function projectGapLimit(gaps) {
  return gaps.length > 40 ? hint('仅显示前 40 条来源缺口，导出的 JSON 保留全部记录。') : ''
}

function projectSources(s) {
  const gaps = new Map(s.sources.map(src => [src.id, []]))
  for (const g of s.gaps.slice(0, 40)) gaps.get(g.source).push(g.activity + ' · ' + projectReasons[g.reason])
  return projectGapLimit(s.gaps) + s.sources.map(src => `<article class="pj-entry">
    <div class="row"><b>${esc(src.id)} · v${src.version}</b><small>${projectKinds[src.kind]}</small>
    ${src.withdrawnOn ? `<small class="bad">撤回日 ${esc(src.withdrawnOn)}</small>` : ''}</div>
    <p>${esc(src.locator)}</p><small>${src.uses.map(u => projectPhases[u]).join('、')} · ${esc(src.from)} 至 ${esc(src.until)}</small>
    ${gaps.get(src.id).length ? `<p class="pending">${esc(gaps.get(src.id).join('，'))}</p>` : ''}
    <details><summary>原件摘要</summary><code>${esc(src.digest)}</code></details></article>`).join('') ||
    hint('本版没有来源。')
}

function projectPanel() {
  const { local, current, base, error, linked } = projectSelection
  const { snapshots } = local ?? project
  const index = current ?? snapshots.length - 1
  const s = snapshots[index], prev = snapshots[base ?? index - 1]
  const { project: p, request: r } = s
  const options = (items, selected) => items.map((v, i) => `<option value="${i}" ${v === selected ? 'selected' : ''}>
    V${v.version} · ${v.request ? esc(v.request.id + ' / ' + v.request.line) : projectStates[v.project.state]}</option>`).join('')
  const fields = projectFields(s)
  const context = (label, value) => `<div><small>${label}</small><b>${esc(value)}</b></div>`
  const details = r ? `<div class="pj-context">
    ${context('路线 / 工艺', fields.路线 + ' / ' + fields.工艺)}
    ${context('场地 / 产线', r.site + ' / ' + r.line)}
    ${context('目标规格 / 规模', r.spec + ' / ' + fields.规模)}
    ${context('操作方 / 受托方', r.operator + ' / ' + (r.contractor ?? '—'))}
    ${context('计划时段', r.start + ' 至 ' + r.end)}
    ${context('判定基准日', r.asOf)}
  </div>` : hint('本版仅记录项目管理信息，未绑定研发请求。')
  return `<div class="scope"><div><div class="row"><span class="tag">${esc(p.id)}</span>
    <h1>${esc(p.name)}</h1><span class="count">${fields.项目状态}</span></div>
    <p class="hint">主体 ${esc(p.owner)}　产品 ${esc(p.product)}　用途 ${esc(p.purpose)}</p></div>
    ${linked ? '' : `<div class="pj-upload"><div class="row">
      ${local ? '<button class="link" data-act="project/reset">清除并返回示例</button>' : ''}
      <button class="search" data-act="page/lab">${icon('lineage', 15)}小试比较与交接</button>
      <button class="search" data-act="page/pilot">${icon('engineering', 15)}中试工程联审</button>
      <button class="search" data-act="project/open">${icon('project', 15)}打开项目视图</button>
      <input hidden id="project-file" type="file" accept=".json,application/json"></div>
      <small>CLI 导出的 JSON · 仅在本页读取，离页清除</small></div>`}</div>
    ${error ? `<p role="alert" class="bad">${error}</p>` : ''}
    ${local && !linked ? '<p class="pj-warning">本地文件 · 未验证摘要和原始记录，请用 CLI 回查项目库。</p>' : ''}
    ${linked ? '' : linkedGuide(s, prev)}
    <section class="panel"><div class="cap"><div class="row">
      <label for="project-version">${local ? '本地' : '示例'}快照</label>
      <select id="project-version" ${linked ? 'disabled' : ''}>${options(snapshots, s)}</select>
      <h2>${r ? projectStages[r.stage] + '请求' : '项目管理'}</h2></div>
      <div class="row">${r?.dossier ? `<span>档案 ${esc(fields.档案)}</span>${badge(s.dossierStatus)}` : '<small>无关联档案</small>'}</div>
    </div>${details}
    ${s.policy === 'synthetic-project/2' && r?.stage === 'lab' ? `<div class="pj-audit">
      <p>用项目库路径替换 STORE，运行下方命令，再从「小试比较与交接」打开生成的 JSON。</p>
      <code>npm run project -- handoff STORE ${esc(p.id)} ${s.version} handoff.json</code>
    </div>` : ''}
    ${!linked && s.policy === 'synthetic-project/3' && r?.stage === 'pilot' ? `<div class="pj-audit">
      <p>用项目库路径替换 STORE，运行下方命令，再从「中试工程联审」打开生成的 JSON。</p>
      <code>npm run project -- review STORE ${esc(p.id)} ${s.version} pilot.json</code>
    </div>` : ''}
    <details class="pj-audit"><summary>版本记录与摘要 · ${esc(s.recordedAt)}</summary>
      ${kv('执行版本', s.engine)}${kv('规则', s.policy)}${kv('快照摘要', s.digest)}${kv('本版哈希', s.hash)}
      ${kv('父版哈希', s.parent ?? '首版')}${r?.dossier ? kv('档案版本哈希', r.dossier.hash) : ''}
    </details></section>
    <div class="pj-grid">
      <section class="panel">${cap('研发活动', `<span class="count">${s.activities.length} 条</span>`)}${projectActivities(s)}</section>
      <section class="panel">${cap('来源与用途', `<span class="${s.gaps.length ? 'pending' : 'count'}">${s.gaps.length} 项来源问题</span>`)}${projectSources(s)}</section>
      <section class="panel">${cap('快照对照', prev ? `<div class="row">
        <select aria-label="基准快照" id="project-base" ${linked ? 'disabled' : ''}>${options(snapshots.slice(0, index), prev)}</select>${icon('arrow', 14)} V${s.version}</div>` : '')}
        ${prev ? projectDiff(prev, s) : hint('首版快照，没有更早的版本。')}</section>
    </div>`
}
