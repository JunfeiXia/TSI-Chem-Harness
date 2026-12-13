// SPDX-License-Identifier: Apache-2.0
// Read-only walkthrough. Coordinator records and signed-in workflows never
// enter this page. All conclusions are replayed by the shared core.
let changeKey = 'supplier'
const reviewNames = { research: '研发', process: '工艺', equipment: '设备', quality: '质量', ehs: 'EHS', procurement: '采购' }
const changeCases = {
  supplier: ['换商申请', '来料变更后有四项依据需要补充', 'X2 的来源、批号和规格发生变化。T2 直接领用该批，T3 接收 T2 产物。原设备检验仍适用。'],
  supplement: ['补证复审', '已补齐原件，仍需四个岗位复审', '新增 Z4、W2、W3 和 J2。范围未变的意见可追溯至 R2。旧答卷只留在原轮次。'],
  dispute: ['复核分歧', '两份独立答卷对整线凭据的判断不同', '专业评审已收齐。第三人另取盲卷，独立核对原件。仲裁完成前无法关闭。'],
  closed: ['仲裁关闭', '申请人已登记关闭凭据 END1', '第三人核对新旧合规记录及补充依据后给出可提审意见。关闭只针对本次资料评审。'],
  overdraw: ['累计超领', '三步收支都平衡，共用批次仍超领 1 g', 'B1 的两笔领用合计 101 g，可用量为 100 g。需追查 N1 和 N3，不能自行认定由哪一步承担差额。'],
  line: ['换线复核', '换线后仍保留上一轮的超领冲突', '切换至 L2，三台设备的能力和检验以及整线凭据均需重查。B1 的问题仍未解决。']
}
const changeStages = { REVIEW: '评审中', REWORK: '待整改', DISPUTE: '待仲裁', READY: '可登记关闭', CLOSED: '已关闭' }
const independentLabels = { PENDING: '待交卷', DISPUTED: '存在分歧', ALIGNED: '两人一致', ADJUDICATED: '已仲裁' }
const roleDecisions = { ACCEPT: '通过', REWORK: '退补', REJECT: '异议' }
const noteReasons = { SUPPORTED: '依据齐全', MISSING: '原件缺失', SCOPE: '范围不符',
  CLARIFY: '需要说明', CONTRADICTION: '存在矛盾', OBJECTION: '专业异议' }
function reviewButton(t) {
  const carry = t.disposition === 'RETAINED'
  const verdict = t.opinion?.verdict
  const text = carry ? '沿用 R' + t.opinion.version :
    verdict ? roleDecisions[verdict] : t.disposition === 'NEW' ? '待评' : '重审'
  const cls = carry ? 'kept' : verdict === 'ACCEPT' ? 'accepted' : verdict === 'REJECT' ? 'rejected' : 'waiting'
  return `<button class="opinion ${cls}" data-act="moc/task:${t.id}"
    aria-label="${reviewNames[t.role]} ${t.step ?? '全线'} ${text}">${text} ${icon('next',12)}</button>`
}
function changePanel() {
  const r = revisions.requests[changeKey]
  const [, title, subtitle] = changeCases[changeKey]
  const after = revisions.versions['R' + r.after.version]
  const steps = after.tables.steps.map(t => t.ref)
  const reviewed = r.tasks.length - r.recheck
  const rows = Object.entries(reviewNames).map(([role, name]) => {
    const duties = r.tasks.filter(t => t.role === role)
    const cells = duties[0].step === null
      ? `<div class="whole"><small>${role === 'ehs' ? '整线范围' : '全部来料'}</small>${reviewButton(duties[0])}</div>`
      : duties.map(reviewButton).join('')
    return `<div class="duty-row"><strong>${name}<small>${duties[0].reviewer}</small></strong>${cells}</div>`
  }).join('')
  const seats = ['A', 'B', 'C'].map(seat => {
    const d = r.decisions.find(item => item.seat === seat)
    const label = seat === 'C' ? '仲裁人' : '复核人 ' + seat
    const empty = seat === 'C' && r.independent !== 'DISPUTED' ? '未启用' : '待交卷'
    return `<div class="vote-line"><div><strong>${label}</strong>
      <small>${d ? d.refs.join(' · ') : '—'}</small></div>${d ? badge(d.status) : '<small>' + empty + '</small>'}</div>`
  }).join('')
  const blockers = r.unresolved.map(id => {
    const f = after.findings.find(x => x.id === id)
    return `<button data-act="moc/gap:${id}" class="moc-gap">${badge(f.status)}
      <span>${esc(revisions.reasons[f.reason] ?? f.reason)}<small>${id}</small></span>${icon('next', 15)}</button>`
  }).join('')
  return `<div class="moc">
    <div class="scope"><div class="row"><h2>工程变更评审</h2><small>仅供演练 · E1</small></div>
      <button class="link" data-act="moc/guide">${icon('info',16)} 如何独立评审</button></div>
    <div class="panel">
    <div class="moc-nav">${Object.entries(changeCases).map(([key, [label]], i) =>
      `<button data-act="moc/${key}" aria-pressed="${key === changeKey}"><small>0${i+1}</small>${label}</button>`).join('')}</div>
    <div class="moc-lead"><div>
      <div class="row"><span class="moc-stage ${r.closed ? 'accepted' : 'waiting'}">${changeStages[r.stage]}</span>
        <small>${r.id} · 第 ${r.round} 轮 · R${r.before.version} → R${r.after.version}</small></div>
      <h2>${title}</h2><p>${subtitle}</p>
      <button class="link" data-act="moc/diff">查看本轮与申请基线的差异 ${icon('next',14)}</button>
    </div><div class="moc-kpi">${[[reviewed + '/' + r.tasks.length,'有效意见'], [r.retained,'其中沿用'], [r.unresolved.length,'未决检查']].map(
      ([n,l]) => `<div><b>${n}</b><small>${l}</small></div>`).join('')}</div></div></div>
    <div class="moc-grid"><section class="panel">
      <div class="cap"><h2>岗位与工序</h2><small>点选意见，追溯版次和原件</small></div>
      <div class="duty-list"><div class="duty-row"><small>岗位</small>${steps.map(step => '<small>'+step+'</small>').join('')}</div>${rows}</div>
      <div class="moc-note"><span>申请人 ${r.owner} · 申请单 ${r.requestRef}</span>
      <button data-act="moc/binding" class="link">核对版本绑定 ${icon('next',14)}</button></div>
    </section><aside><section class="panel">
      <div class="cap"><h2>独立复核</h2><small>${independentLabels[r.independent]}</small></div>
      <div class="seat-list">${seats}</div>
      <p class="moc-note">脚本模拟答卷，未进行真人评审。</p>
    </section><section class="panel">
      <div class="cap"><h2>关闭条件</h2><small>${changeStages[r.stage]}</small></div>
      <div class="seat-list">${blockers || hint(r.closed ? '本次变更记录已归档，未授予试验或生产权限。' :
        r.recheck ? '资料缺口已消除，需完成岗位复审和新一轮独立复核。' : '岗位意见已收齐，等待独立仲裁。')}</div>
    </section></aside></div></div>`
}

function changeAction(key) {
  if (Object.hasOwn(revisions.requests, key)) { changeKey = key; render(); return }
  const r = revisions.requests[changeKey]
  const [kind, id] = key.split(':')
  const after = revisions.versions['R' + r.after.version]
  const raw = refs => originals({ records: Object.values(after.tables).flat() }, refs)
  if (kind === 'diff') {
    clearComparison()
    selection.before = 'R' + r.before.version
    selection.after = 'R' + r.after.version
    state.page = 'versions'
    render()
  } else if (kind === 'binding') {
    show('核对版本绑定', kv('申请', r.id) + kv('轮次', r.round) + kv('基线报告', r.before.digest) +
      kv('本次报告', r.after.digest) + kv('轮次摘要', r.binding) +
      hint('这里展示固定演练的报告摘要。本机留版还会绑定版本链哈希，换版后不接受旧答卷。'))
  } else if (kind === 'guide') {
    show('如何独立评审', '<p>在源码仓库中执行以下命令，在新目录生成独立的虚构试评。</p><pre>npm run change -- demo ../change-demo</pre>' +
      '<p>由协调人保管 trial 目录。岗位人员只领取各自的意见表。两名独立复核人分别领取 A.html 和 B.html，不共享目录、答卷或评审结果。</p>' +
      '<p>两份答卷的结论或引用不同，才可生成第三张盲卷。仅当前版检查全部覆盖、岗位意见齐全且独立结论为可提审，申请人才可登记关闭。</p>' +
      hint('完整操作见 docs/change.md。本页不接受用户答卷。'))
  } else if (kind === 'task') {
    const t = r.tasks.find(t => t.id === id)
    if (!t) return
    const o = t.opinion
    const detail = o ? kv('意见单', o.noteRef) + kv('专业意见', roleDecisions[o.verdict] + ' · ' + noteReasons[o.reason]) +
      kv('意见绑定版次', 'R' + o.version + (t.disposition === 'RETAINED' ? ' · 依据未变，沿用' : ' · 本轮')) +
      kv('意见轮次摘要', o.binding) : hint('本轮未收到有效意见，需重新核对。')
    show(reviewNames[t.role] + ' · ' + (t.step ?? '全局'), kv('评审人', t.reviewer) +
      kv('当前档案', 'R' + r.after.version) + detail + (t.previous ? kv('上轮意见单', t.previous) : '') +
      kv('任务范围摘要', t.digest) + kv('检查数', t.checks.length) + kv('未决事项', t.unresolved.join(' · ') || '无') +
      '<h3>当前范围的原件</h3>' + raw(t.refs))
  } else if (kind === 'gap') {
    const f = after.findings.find(item => item.id === id)
    if (!f) return
    show('未决检查 · ' + id, hint(revisions.reasons[f.reason]) +
      kv('涉及岗位', [...new Set(r.tasks.filter(t => t.unresolved.includes(id)).map(t => reviewNames[t.role]))].join('、')) +
      raw(f.refs))
  }
}
function exportChange() {
  saveRevisionFile('TSI-change-' + changeKey + '.json', JSON.stringify(revisions.requests[changeKey], null, 2), 'application/json')
  toast('已导出虚构变更评审 · JSON')
}
