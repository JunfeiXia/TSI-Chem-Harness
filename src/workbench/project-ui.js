// SPDX-License-Identifier: Apache-2.0
const projectStates = { active: '进行中', paused: '已暂停', archived: '已归档' }
const projectStages = { route: '路线选择', lab: '小试', pilot: '中试', industrial: '工业化试验', transfer: '技术移交', change: '变更' }
const projectPhases = { design: '设计', plan: '计划', results: '结果' }
const projectOutcomes = { hypothesis: '假设', planned: '拟执行', observed: '已观察', failed: '失败', inconclusive: '未定' }
const projectKinds = { literature: '文献', experiment: '试验', equipment: '设备', material: '原料', quality: '质量', compliance: '合规', process: '工艺' }
const projectReasons = { withdrawn: '已撤回', out_of_window: '不在有效期内', use_not_allowed: '用途不符' }
const projectSelection = { local: null, current: null, base: null, error: '', pending: null }

// Only inspect the view envelope and fields needed for local display. The CLI
// verifies original records and hashes. This reader has no project store access.
function isProjectView(view) {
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
  const snapshot = shape({
    contract: v => v === 'tsi.project-summary/1', ...flags, version: positive, hash, parent: optional(hash),
    digest: hash, recordedAt: text, engine: text, policy: text, request: optional(request),
    project: shape({ id, name: text, owner: id, product: id, purpose: text, state: choice(projectStates) }),
    activities: list(activity, 256), sources: list(source, 128), changes: list(text, 1024),
    dossierStatus: v => v === null || ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT'].includes(v),
    gaps: list(shape({ activity: id, source: id, reason: choice(projectReasons) }), 256 * 128 * 3)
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
  Object.assign(projectSelection, { local: null, current: null, base: null, error: '', pending: null })
}

window.addEventListener('pagehide', () => {
  // A browser may retain a page in its back/forward cache.
  if (projectSelection.local || projectSelection.pending) {
    clearProject()
    render()
  }
})

async function loadProject(file) {
  if (!file || state.page !== 'project') return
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
  if (action === 'open') return byId('project-file').click()
  if (action === 'reset') { clearProject(); render() }
  if (action === 'export') {
    const view = projectSelection.local ?? project
    saveRevisionFile('TSI-project-' + view.projectId + '.json', JSON.stringify(view), 'application/json')
  }
}

function projectSelect(id, value) {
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
  if (!changes.length) return hint('项目、请求、活动和来源相同。')
  return `<div class="pj-diff">${changes.join('')}</div>` +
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

function projectSources(s) {
  const gaps = new Map(s.sources.map(src => [src.id, []]))
  for (const g of s.gaps) gaps.get(g.source).push(g.activity + ' · ' + projectReasons[g.reason])
  return s.sources.map(src => `<article class="pj-entry">
    <div class="row"><b>${esc(src.id)} · v${src.version}</b><small>${projectKinds[src.kind]}</small>
    ${src.withdrawnOn ? `<small class="bad">撤回日 ${esc(src.withdrawnOn)}</small>` : ''}</div>
    <p>${esc(src.locator)}</p><small>${src.uses.map(u => projectPhases[u]).join('、')} · ${esc(src.from)} 至 ${esc(src.until)}</small>
    ${gaps.get(src.id).length ? `<p class="pending">${esc(gaps.get(src.id).join('，'))}</p>` : ''}
    <details><summary>原件摘要</summary><code>${esc(src.digest)}</code></details></article>`).join('') ||
    hint('本版没有来源。')
}

function projectPanel() {
  const { local, current, base, error } = projectSelection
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
    <div class="pj-upload"><div class="row">
      ${local ? '<button class="link" data-act="project/reset">清除并返回示例</button>' : ''}
      <button class="search" data-act="project/open">${icon('project', 15)}打开项目视图</button>
      <input hidden id="project-file" type="file" accept=".json,application/json"></div>
      <small>CLI 导出的 JSON · 仅在本页读取，离页清除</small></div></div>
    ${error ? `<p role="alert" class="bad">${error}</p>` : ''}
    ${local ? '<p class="pj-warning">本地文件 · 未验证摘要和原始记录，请用 CLI 回查项目库。</p>' : ''}
    <section class="panel"><div class="cap"><div class="row">
      <label for="project-version">${local ? '本地' : '示例'}快照</label>
      <select id="project-version">${options(snapshots, s)}</select>
      <h2>${r ? projectStages[r.stage] + '请求' : '项目管理'}</h2></div>
      <div class="row">${r?.dossier ? `<span>档案 ${esc(fields.档案)}</span>${badge(s.dossierStatus)}` : '<small>无关联档案</small>'}</div>
    </div>${details}
    <details class="pj-audit"><summary>版本记录与摘要 · ${esc(s.recordedAt)}</summary>
      ${kv('执行版本', s.engine)}${kv('规则', s.policy)}${kv('快照摘要', s.digest)}${kv('本版哈希', s.hash)}
      ${kv('父版哈希', s.parent ?? '首版')}${r?.dossier ? kv('档案版本哈希', r.dossier.hash) : ''}
    </details></section>
    <div class="pj-grid">
      <section class="panel">${cap('研发活动', `<span class="count">${s.activities.length} 条</span>`)}${projectActivities(s)}</section>
      <section class="panel">${cap('来源与用途', `<span class="${s.gaps.length ? 'pending' : 'count'}">${s.gaps.length} 项来源问题</span>`)}${projectSources(s)}</section>
      <section class="panel">${cap('快照对照', prev ? `<div class="row">
        <select aria-label="基准快照" id="project-base">${options(snapshots.slice(0, index), prev)}</select>${icon('arrow', 14)} V${s.version}</div>` : '')}
        ${prev ? projectDiff(prev, s) : hint('首版快照，没有更早的版本。')}</section>
    </div>`
}
