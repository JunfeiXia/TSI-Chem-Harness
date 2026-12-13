// SPDX-License-Identifier: Apache-2.0
// A single, deterministic review topic per row. Never use the evaluation
// label, case number or a preferred answer to select a topic.
const topic = { balance:'process', impurity:'quality', equipment:'equipment',
  compliance:'compliance', supply:'material' }
const proof = { equipment:'equipment', inspections:'equipment', supply:'material',
  compliance:'compliance', scope:'compliance' }

function classify({ table, changed, kind, links }) {
  if (Object.hasOwn(proof,table)) return proof[table]
  const issue = links.find(l => !l.previous && l.direct >= 2 && l.f.status !== 'PASS')
  if (issue) return topic[issue.f.domain]
  const touches = (...fields) => fields.some(f => changed.includes(f))
  if (kind === 'changed' && touches('analyte','method','low','high') &&
      !touches('amount','unit','residue','lot','step')) return 'quality'
  if (table === 'sources') return 'material'
  if (table === 'steps' && touches('asset','min','max','volumeUnit')) return 'equipment'
  return 'process'
}

export function diversify(scored, items) {
  const themes = new Set()
  const missing = new Set()
  for (const [i,item] of items.entries()) {
    const row = scored[i]
    row.domain = classify(item)
    row.diversityPenalty = 0
    if (item.kind === 'removed' && item.links.some(l => l.direct >= 2 &&
        ['missing_record','missing_capability'].includes(l.f.reason))) missing.add(row.ref)
    if (row.issues.length || (item.kind !== 'same' && item.kind !== 'removed' &&
        item.changed.some(k => k !== 'scopeKey' && k !== 'reviewer'))) themes.add(row.domain)
  }
  // Preserve the first choice. Only discount repetitive, already covered
  // material in a mixed change. Scores can only fall as coverage increases.
  const seen = new Map()
  return (chosen, remaining) => {
    if (themes.size < 2) return
    // After the first original, reserve room for the other side of a
    // non-passing comparison. Unrelated renewals shouldn't outrank it.
    if (!seen.size && remaining.some(row => row.issues.length)) {
      for (const row of remaining) {
        if (row.issues.length || missing.has(row.ref)) continue
        row.diversityPenalty = 58
        row.score -= row.diversityPenalty
        row.reasons.push('先核对未决检查的直接依据')
      }
    }
    const group = chosen.domain + '/' + chosen.table
    const count = (seen.get(group) ?? 0) + 1
    seen.set(group, count)
    if (count !== 2) return
    for (const row of remaining) {
      if (row.diversityPenalty || row.domain !== chosen.domain || row.table !== chosen.table ||
          row.issues.length || row.kind === 'removed') continue
      row.diversityPenalty = 18
      row.score -= row.diversityPenalty
      row.reasons.push('同领域已有优先原件，兼顾其他变更')
    }
  }
}
