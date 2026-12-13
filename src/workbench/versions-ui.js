// SPDX-License-Identifier: Apache-2.0
const selection = { before: 'R1', after: 'R2', local: null }
const snapshots = { R1: '初始档案', R2: '来料变更', R3: '补充凭据', R4: '超额分配', R5: '产线调整' }
const sheetIndex = Object.fromEntries(revisions.sheets.map(s => [s.key, s]))
function compared() {
  const { before, after, local } = selection
  return local ?? { diff: revisions.comparisons[before + '/' + after],
    before: revisions.versions[before], after: revisions.versions[after] }
}
function clearComparison() {
  selection.local = null
  if (state.page === 'versions') dialog.innerHTML = ''
}
function pickRevision(id, value) {
  if (!Object.hasOwn(snapshots, value) || selection.local) return
  const key = id === 'beforeRevision' ? 'before' : 'after'
  const other = key === 'before' ? 'after' : 'before'
  if (selection[other] === value) selection[other] = selection[key]
  selection[key] = value
  render()
  byId(id).focus({ preventScroll: true })
}

function saveRevisionFile(name, data, type) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
function downloadRevision() {
  const { diff } = compared()
  const ids = selection.local ? 'local' : selection.before + '-' + selection.after
  saveRevisionFile('TSI-diff-' + ids + '.json', JSON.stringify(diff, null, 2), 'application/json')
  toast('已导出字段变化和复核事项 · JSON')
}

function versionSelection(side) {
  const value = selection[side]
  const data = compared()[side]
  const label = side === 'before' ? '变更前' : '变更后'
  const options = Object.entries(snapshots).map(([id, title]) =>
    `<option value="${id}" ${id === value ? 'selected' : ''}>${id} · ${title}</option>`).join('')
  return `<div class="version-side">
    <div class="row"><small>${label}</small>${badge(data.status)}</div>
    ${selection.local ? `<strong>${esc(data.dossierId)} · ${label}文件</strong>` :
      `<select id="${side}Revision" aria-label="${label}版本">${options}</select>`}
    <small>${data.tables.sources.length} 条来料 · ${data.tables.steps.length} 步 · ${data.tables.uses.length} 次领用</small>
    <button class="link" data-act="versions/${side}">${icon('list',14)} 记录与摘要 ${icon('next',13)}</button></div>`
}

function versionChanges(diff) {
  const value = x => x == null ? '—' : esc(x)
  if (!diff.changes.length) return hint('规范化后的档案字段完全一致。')
  return diff.changes.map(({ ref, table, kind, fields }) => {
    const s = sheetIndex[table]
    const cells = fields.map(f => `<div class="field-row"><small>${esc(s.columns.find(c => c.key === f.key).title)}</small>
      <code>${value(f.before)}</code>${icon('arrow',14)}<code>${value(f.after)}</code></div>`).join('')
    return `<div class="changed-record"><div class="row"><strong>${esc(s.title)} · ${esc(ref)}</strong>
      <span class="tag">${({ added: '新增', removed: '移除', changed: '修改' })[kind]}</span></div>${cells}</div>`
  }).join('')
}

function revisionFinding(f, side) {
  const [domain, kind, ref] = f.id.split('.')
  const check = { source: '来料', qualification: '供应资质', fit: '设备能力', inspection: '设备检验',
    scope: '合规范围', step: '工序收支', allocation: '批次分配' }[kind] ?? '杂质接收'
  const name = [ref ?? (domain === 'impurity' ? kind : ''), check].filter(Boolean).join(' · ')
  return `<button class="version-check" data-act="versions/${side}:${esc(f.id)}">
    <span><strong>${esc(name)}</strong><small>${esc(revisions.reasons[f.reason] ?? f.reason)}</small></span>
    ${badge(f.status)}${icon('next', 14)}</button>`
}

function versionsPanel() {
  const { diff, before, after } = compared()
  const closed = diff.findings.filter(f => f.before && f.before.status !== 'PASS' && f.after?.status === 'PASS')
  const open = diff.unresolved.toSorted((a, b) => Number(b.status === 'BLOCK') - Number(a.status === 'BLOCK'))
  const source = selection.local ? (diff.synthetic ? '本机虚构文件' : '本机脱敏文件') : '内置虚构演练'
  const count = diff.changes.reduce((n, c) => n + c.fields.length, 0)
  const removed = before.tables.steps.filter(s => !after.tables.steps.some(t => t.ref === s.ref))
  const chips = [...after.tables.steps, ...removed].map(s => {
    const direct = diff.directSteps.includes(s.ref)
    const indirect = diff.downstreamSteps.includes(s.ref)
    const label = removed.includes(s) ? '已移除' : direct ? '直接影响' : indirect ? '下游影响' : '未标记变化'
    return `<span class="step-chip ${direct ? 'direct' : indirect ? 'inherited' : ''}"><b>${s.ref}</b> ${label}</span>`
  }).join('')
  return `<div class="versions">
    <div class="scope"><div class="row"><h2>工程档案对照</h2><small>${esc(source)} · ${esc(diff.dossierId)}</small></div>
    <div class="row">
      <button class="link" data-act="versions/template">${icon('export',15)} Excel 模板</button>
      <button class="link" data-act="versions/example">样例</button>
      ${selection.local ? '<button class="link" data-act="versions/clear">清除本机对照</button>' : ''}
      <button class="primary" data-act="versions/import">${icon('copy')} 对比两个文件</button></div></div>
    <div class="version-grid"><div class="version-main">
    <section class="panel version-pair">${versionSelection('before')}
      <div class="version-arrow">${icon('arrow',22)}</div>${versionSelection('after')}
      <div class="version-impact"><div class="row">${chips}</div>
      <small>${diff.globalChanged ? '整线范围或全局检查有变化' : '整线范围及全局检查未变'} · 工序按顺序号排列</small></div>
    </section>
    <section class="panel"><div class="cap"><h2>字段变化</h2><small>${diff.changes.length} 条记录 · ${count} 个字段</small></div>
      <div class="change-list">${versionChanges(diff)}</div></section></div>
    <aside class="panel"><div class="cap"><h2>变更后待处理</h2><span class="count">${open.length} 项</span></div>
      <div class="audit-list">${open.map(f => revisionFinding(f, 'after')).join('') || hint('当前资料齐备，可提交人工复核。')}
      ${closed.length ? `<h3>已恢复覆盖 · ${closed.length} 项</h3>${closed.map(f => revisionFinding(f.after, 'after')).join('')}` : ''}
      <button class="link" data-act="versions/changes">检查项与原件变化 ${icon('next', 15)}</button>
      <p class="hint">按原件编号比对字段，按领用关系追溯影响范围。移除检查项不计入已恢复。</p>
      </div></aside></div>
    <p class="hint">${selection.local ? '当前文件仅供临时对照。离开本页或清除对照后需重新选择文件。' :
    '选择变更前后版本，或导入同一档案的两个文件。正式留版请使用本机 dossier 命令。'} 评审结果不构成试验或生产授权。</p></div>`
}

function openIntake() {
  if (!token) return show('本机文件对照', hint('离线版可切换五个示例版本并下载模板。要对比自己的文件，请在源码仓库运行 npm run workbench，然后进入本机工作台的「版本对照」。'))
  const file = (label, name) => `<label>${label}<input type="file" id="${name}" accept=".xlsx,.json"></label>`
  show('对比两个文件', `<div class="file-compare">
    <p>选择同一档案的两个标准 Excel 或 JSON 文件，每份不超过 4 MiB。仅限虚构或已获授权的脱敏数据。</p>
    ${file('变更前', 'fileBefore')}${file('变更后', 'fileAfter')}
    ${hint('点击后仅交给本机服务临时解析。不会写入版本库，不发送给模型。')}
    <p role="status" class="bad" id="fileStatus"></p>
    <button class="primary" data-act="versions/submit">开始对比</button></div>`)
  const form = dialog.querySelector('.file-compare')
  dialog.addEventListener('close', () => form.remove(), { once: true })
}

async function filePair(file) {
  if (!file || !/\.(xlsx|json)$/i.test(file.name) || !file.size || file.size > 4194304) {
    throw new Error('size')
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  let text = ''
  for (let start = 0; start < bytes.length; start += 16384) text += String.fromCharCode(...bytes.subarray(start, start + 16384))
  return [file.name.split('.').at(-1).toLowerCase(), btoa(text)]
}

async function submitFiles() {
  const status = byId('fileStatus')
  if (!status || !token) return
  const submit = dialog.querySelector('[data-act="versions/submit"]')
  submit.disabled = true
  status.textContent = '正在本机核对档案…'
  const controller = new AbortController()
  dialog.addEventListener('close', () => controller.abort(), { once: true })
  try {
    const pair = await Promise.all(['fileBefore', 'fileAfter'].map(id => filePair(byId(id).files[0])))
    const response = await fetch('/api/dossier', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TSI-Token': token },
      body: JSON.stringify(pair), signal: controller.signal
    })
    const data = await response.json()
    if (status !== byId('fileStatus') || !dialog.open || state.page !== 'versions') return
    if (!response.ok) {
      status.textContent = data.error === 'invalid_dossier' ? (data.index ? '变更后 · ' : '变更前 · ') + data.message :
        data.error === 'incompatible' ? '档案编号、数据类型或授权范围不一致。' : '本机服务无法核对，请刷新页面后重试。'
      return
    }
    selection.local = data
    dialog.close()
    dialog.innerHTML = ''
    render()
  } catch (e) {
    status.textContent = e.message === 'size' ? '请选两份非空 .xlsx 或 .json 文件，每份不超过 4 MiB。' : '未完成本机核对。'
  } finally { submit.disabled = false }
}

function revisionAction(action) {
  if (['template', 'example'].includes(action)) {
    const bytes = Uint8Array.from(atob(revisions.files[action]), c => c.charCodeAt(0))
    return saveRevisionFile(action + '.xlsx', bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  }
  if (action === 'clear') { clearComparison(); return render() }
  if (action === 'import') return openIntake()
  if (action === 'submit') return submitFiles()
  const result = compared()
  const [side, id] = action.split(':')
  const raw = row => `<pre>${esc(JSON.stringify(row, null, 2))}</pre>`
  if (side === 'changes') return show('检查项与原件变化', result.diff.findings.map(f =>
    `<details class="raw-evidence"><summary>${esc(f.id)} · ${labels[f.before?.status] ?? '新增'} → ${labels[f.after?.status] ?? '移除'}</summary>${raw(f)}</details>`).join('') || hint('检查项没有变化。'))
  if (side !== 'before' && side !== 'after') return
  const report = result[side]
  const rows = Object.values(report.tables).flat()
  if (id) {
    const finding = report.findings.find(f => f.id === id)
    if (!finding) return
    return show(id, raw(finding) + originals({ records: rows }, finding.refs))
  }
  show((side === 'before' ? '变更前' : '变更后') + ' · 档案记录',
    kv('档案摘要', report.digest) + kv('整线范围', report.scopes.line) +
    Object.entries(report.scopes.steps).map(([step, key]) => kv('工序 ' + step, key)).join('') +
    Object.entries(report.tables).map(([key, records]) =>
      `<details class="raw-evidence"><summary>${esc(sheetIndex[key].title)} · ${records.length}</summary>${raw(records)}</details>`).join(''))
}
