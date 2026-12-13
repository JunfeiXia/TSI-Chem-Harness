// SPDX-License-Identifier: Apache-2.0
// Show only the built-in, precomputed exercises. Reviewer sheets and private
// cases are outside this document. Never infer a verdict in the browser.
const verifyTopics = {
  V01: '双步台账', V02: '产出与余料', V03: '杂质接收', V04: '实测记录',
  V05: '设备容量', V06: '检验时段', V07: '供应资质', V08: '合规结论',
  V09: '三步台账', V10: '跨步分配', V11: '杂质区间', V12: '供应商变更',
  V13: '容量边界', V14: '产线变更', V15: '多份结论', V16: '综合复核'
}
const verifyDomains = { balance: '物料收支', impurity: '杂质交接', equipment: '设备适配',
  supply: '供应核验', compliance: '合规范围' }
const verifyReasons = {
  source_verified: '来料批次、供应商与规格对应', scope_covered: '档案覆盖本次申请范围和时段',
  balanced: '输入质量等于产出与余料之和', prior_lot: '来源批次已登记且先于接收工序',
  contained: '实测区间符合接收要求', volume_covered: '设备能力覆盖需求区间',
  allocated: '已登记的分配总量与可用量一致', unbalanced_step: '输入与产出加余料不一致',
  disjoint: '实测区间与接收范围没有交集', missing_assay_or_limits: '缺少实测记录或接收要求',
  disjoint_volume: '设备能力和需求区间没有交集', incomplete_window: '仅覆盖部分申请时段',
  unverified_record: '复核依据不完整或原件不适用', explicit_rejection: '范围内存在有效否决',
  overdrawn_lot: '分配总量超过已登记的可用量', partial_coverage: '实测区间仅部分符合接收要求',
  scope_changed: '原件与申请范围不符', partial_volume: '设备能力只覆盖部分需求'
}
function verifyTitle(f) {
  const [, kind, key] = f.id.split('.')
  if (f.domain === 'impurity') return f.step + ' · 输入 ' + key
  return { source: '起始批记录', qualification: '供应证明', scope: '合规结论', step: key + ' · 本步收支',
    input: key + ' · 批次来源', allocation: key + ' · 批次分配', fit: key + ' · 工作容积',
    inspection: key + ' · 设备检验' }[kind]
}

function verificationPanel() {
  const r = verification[state.caseId]
  const { scope, source, steps, supply, compliance } = r.facts
  const select = ['P1', 'P2'].map(process => {
    const ids = Object.keys(verification).filter(id => verification[id].facts.scope.process === process)
    return `<div role="group" aria-label="流程 ${process}"><b>${process} · ${process === 'P1' ? '两步' : '三步'}</b>
      ${ids.map(id => `<button data-act="case/${id}" aria-pressed="${r.caseId === id}" title="${verifyTopics[id]}">
        <small>${id}</small>${verifyTopics[id]}</button>`).join('')}</div>`
  }).join('')
  const mass = p => esc(p.amount + ' ' + p.unit)
  const range = p => p ? esc(p.bounds.join('–') + ' ' + p.unit) : '缺实测'
  const period = p => esc(p.from + ' 至 ' + p.until)
  const stateName = p => p.withdrawn ? '已撤回' : ({ verified: '已核验', pending: '待核验', rejected: '否决' })[p.state]
  const rowTone = id => tone(r.findings.find(f => f.id === id).status)
  // Every public case has one receiving position per step. Display both
  // actual and required values even when an old record no longer applies.
  const rows = steps.map((s, index) => {
    const input = s.inputs[0]
    const origin = index ? steps[index - 1].output : source
    return `<tr><th scope="row">${s.id}<small>${s.asset}</small></th>
      <td class="${rowTone('balance.allocation.' + input.lot)}">${esc(input.lot)} · ${mass(input)}<small>可用 ${mass(origin)}</small></td>
      <td class="${rowTone('balance.step.' + s.id)}">${esc(s.output.lot)} · ${mass(s.output)}<small>余料 ${mass(s.residue)}</small></td>
      <td class="${rowTone('impurity.' + s.id + '.1')}">${range(origin.assay)}<small>接收 ${range(input.accept)}</small></td>
      <td class="${rowTone('equipment.fit.' + s.id)}">${range(s.demand)}<small>可用 ${range(s.capability)}</small></td>
      <td class="${rowTone('equipment.inspection.' + s.id)}">${esc(s.inspection.until)}<small>自 ${esc(s.inspection.from)}</small></td></tr>`
  }).join('')
  // Keep the most urgent finding visible without expanding every section
  // of a mixed dossier. Other groups retain their own status and counts.
  const priority = { BLOCK: 0, UNKNOWN: 1, CONDITIONAL: 2, PASS: 3 }
  const focus = r.gaps.toSorted((a, b) => priority[a.status] - priority[b.status])[0]?.domain
  const results = Object.entries(verifyDomains).map(([domain, name]) => {
    const status = r.domains[domain]
    const list = r.findings.filter(f => f.domain === domain)
    const checks = list.toSorted((a, b) => priority[a.status] - priority[b.status]).map(f =>
      `<button class="verify-check ${f.status === 'PASS' && status !== 'REVIEWABLE' ? 'verify-covered' : ''}" data-act="proof/${esc(f.id)}"><span><b>${esc(verifyTitle(f))}</b>
        <small>${esc(verifyReasons[f.reason] ?? f.reason)}</small></span>
        <span class="${tone(f.status)}">${labels[f.status]}</span>${icon('next', 14)}</button>`).join('')
    return `<details ${domain === focus ? 'open' : ''}><summary>${icon('next', 15)}<b>${name}</b>
      <small>${list.filter(f => f.status === 'PASS').length} / ${list.length}</small>
      ${badge(status === 'REVIEWABLE' ? 'PASS' : status)}</summary>${checks}</details>`
  }).join('')
  return `<div class="verification-panel">
    <div class="verify-title"><h1>工程档案核查</h1><span>16 份固定虚构档案，仅供核查演练</span></div>
    <div class="verify-cases">${select}</div>
    <div class="verify-grid">
      <section class="panel verify-facts"><div class="cap"><div class="row"><span class="tag">${r.caseId}</span>
        <h2>${verifyTopics[r.caseId]}</h2></div>${badge(r.status)}</div>
        <div class="source-strip"><span>场地 ${scope.site}　产线 ${scope.line}　流程 ${scope.process}</span>
          <span>核查期 ${scope.start} 至 ${scope.end}</span></div>
        <div class="scroll" tabindex="0" aria-label="工序记录对照"><table aria-label="批次、实测和设备区间">
          <thead><tr><th>工序 / 设备</th><th>输入批次</th><th>产出批次</th><th>杂质实测</th><th>容积需求</th><th>检验截止</th></tr></thead>
          <tbody>${rows}</tbody></table></div>
        <div class="note">${icon('info', 15)}<span><span class="verify-swipe">左右滑动查看设备列。</span>每行比较来料实测与接收范围。杂质 I1 采用方法 M1 的色谱面积百分比。</span></div>
        <div class="verify-scope">
          <h2>供应与合规原件</h2>
          <div><b>申请 ${scope.ref}</b><span>供应商 ${scope.supplier} · ${scope.lot} · ${scope.spec}</span><span>产线 ${scope.line}</span></div>
          ${[...supply, ...compliance].map(p => `<div><b>${p.line ? '合规' : '供应'} ${p.ref}</b>
            <span>供应商 ${p.supplier} · ${p.lot} · ${p.spec}${p.line ? ' · ' + p.line : ''}<small>${period(p)}</small></span>
            <span>${stateName(p)}</span></div>`).join('')}
          <small>原件状态仅表示原范围内的记录。当前适用性见分项核查。</small>
        </div>
      </section>
      <aside class="panel verify-results">
        <div class="cap"><h2>分项核查</h2><span class="count">${r.gaps.length} 项需处理</span></div>
        <p>展开检查项查看依据和原件。数量为已覆盖项 / 全部项。</p>${results}
      </aside>
    </div></div>`
}

function showVerificationProof(id) {
  const r = verification[state.caseId]
  const f = r.findings.find(item => item.id === id)
  if (!f) return
  const { scope, source, supply, compliance, steps } = r.facts
  const records = [scope, source, ...supply, ...compliance, ...steps.flatMap(s => [s, s.capability, s.inspection])]
  const originals = f.refs.map((ref, index) => {
    const item = records.find(row => row.ref === ref)
    return `<details class="raw-evidence" ${index === 1 ? 'open' : ''}>
      <summary>${esc(ref)} · ${item === scope ? '核查申请' : '虚构原件'}</summary>
      <pre>${esc(JSON.stringify(item, null, 2))}</pre></details>`
  }).join('')
  show(r.caseId + ' · ' + verifyDomains[f.domain] + ' · ' + verifyTitle(f),
    `<div class="verify-evidence"><div class="row">${badge(f.status)}
       <strong>${esc(verifyReasons[f.reason] ?? f.reason)}</strong></div>
       <code>${esc(f.id)} · ${esc(f.reason)}</code>${originals}</div>`)
}
