// SPDX-License-Identifier: Apache-2.0
// The source or step is the comparison target. The proof is independently
// identified by its foreign key, not by position, site or a shared lot name.
const proofKeys = {
  equipment: ['step','equipment.fit'], inspections: ['step','equipment.inspection'],
  supply: ['source','supply.qualification']
}
const identity = ['lot','spec','supplier']
const demand = ['asset','min','max','volumeUnit']
const changed = (item,keys) => item.kind === 'changed' && item.changed.some(k => keys.includes(k))

export function locateEvidence(items, scored, report) {
  const rows = new Map(scored.map(row => [row.ref,row]))
  const current = new Map(items.filter(i => i.kind !== 'removed').map(i => [i.ref,i]))
  const scope = report.tables.scope[0]
  const claim = (row, value, why) => {
    if (value > row.focusScore) {
      row.focusScore = value
      row.basis = why
    }
  }
  for (const row of scored) {
    row.focusScore = 0
    row.anchors = []
    row.basis = ''
  }
  for (const proof of current.values()) {
    const keys = proofKeys[proof.table]
    if (!keys) continue
    const [key, check] = keys
    const parent = current.get(proof.row[key])
    const material = key === 'source'
    if (parent?.table !== (material ? 'sources' : 'steps')) continue
    const link = proof.links.find(l => !l.previous && l.f.id === check + '.' + parent.ref)
    if (!link || !link.f.refs.includes(parent.ref)) continue
    const { f } = link
    const target = rows.get(parent.ref)
    const evidence = rows.get(proof.ref)
    const matches = material ? identity.every(k => proof.row[k] === parent.row[k]) :
      proof.row.asset === parent.row.asset && (proof.table === 'equipment'
        ? proof.row.scopeKey === report.scopes.steps[parent.ref]
        : proof.row.site === scope.site && proof.row.line === scope.line)
    // A comparison partner is never a claim of valid coverage. For example
    // an obsolete certificate can explain a mismatch but cannot earn credit
    // from a different, passing certificate for the same check.
    if (link.direct < 2) continue
    if (f.status === 'PASS' && (!matches || proof.row.state !== 'verified' || !proof.row.reviewer ||
        (proof.table !== 'equipment' && (!proof.row.from || !proof.row.until ||
         proof.row.from > scope.start || proof.row.until < scope.end)))) continue
    target.anchors.push(proof.ref)
    evidence.anchors.push(parent.ref)
    const edit = changed(parent,material ? identity : proof.table === 'equipment' ? demand : ['asset'])
    if (f.reason === 'scope_changed' && !matches && edit && proof.kind === 'same') {
      claim(evidence, 18, material ? '原资质与变更后的来料身份不符' : '原能力或检验记录与变更工序不符')
    }
    if (!matches) continue
    if (edit && f.status === 'PASS' && !target.issues.length &&
        !changed(parent, ['amount','unit','residue','method','analyte','low','high'])) {
      if (material) {
        const propagates = parent.links.some(l => l.f.reason === 'scope_changed' &&
          ['equipment','compliance'].includes(l.f.domain))
        claim(target, propagates ? 28 : 1, propagates ? '来料变更关联未覆盖的下游范围' : '定位本次变更的来料身份')
        claim(evidence, 9, '资质与变更的来源、供应商、批号及规格逐项对应')
      } else {
        claim(target, 14, '变更工序与设备原件逐项对应')
        if (proof.table === 'equipment') claim(evidence, 16, '能力原件与工序资产和适用范围一致')
        else claim(evidence, 9, '检验记录与变更工序的资产、厂区及产线一致')
      }
    }
    if (proof.kind === 'added' && f.status === 'PASS') claim(evidence, 2, '优先核对本版有效原件')
    if (f.reason === 'ambiguous_records' && proof.kind === 'same') {
      claim(evidence, 36, '同时核对相同对象的既有候选记录')
    }
    if (f.reason === 'unverified_record' && proof.kind === 'added' && edit) {
      claim(evidence, 32, '新增凭据与变更对象一致，复核状态待确认')
    }
  }
  for (const [i,item] of items.entries()) {
    const row = scored[i]
    if (item.kind === 'added' && item.table === 'compliance' && item.row.state === 'verified' &&
        item.row.reviewer && item.row.from && item.row.until && item.row.from <= scope.start && item.row.until >= scope.end &&
        item.links.some(l => l.direct >= 2 && l.f.status === 'PASS')) {
      claim(row, 2, '优先核对本版有效原件')
    }
    if (row.basis) row.reasons.push(row.basis)
    delete row.basis
    row.anchors.sort()
    row.score += row.focusScore
  }
}

// A lead must address the exact check. A document cited as provenance,
// an expired alternative or an unrelated renewal does not break a tie.
export function leadCredit(item, link) {
  if (!link || link.previous || link.direct < 2) return 0
  const { f } = link
  if (f.status === 'PASS' && (item.kind === 'same' ||
      (item.changed.length && item.changed.every(k => k === 'scopeKey' || k === 'reviewer')))) return 0
  if (f.reason === 'explicit_rejection' && item.row.state !== 'rejected') return 0
  if (item.table === 'scope' && f.domain !== 'compliance' && !f.reason.includes('window')) return 0
  if (Object.hasOwn(proofKeys,item.table)) {
    const [key,check] = proofKeys[item.table]
    if (check + '.' + item.row[key] !== f.id) return 0
  }
  return 7
}
