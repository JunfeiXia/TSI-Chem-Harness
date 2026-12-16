// SPDX-License-Identifier: Apache-2.0
// A fictional account for the same identifiers used in PJ4 V2. Sharing an
// identifier does not import any P5 decisions or confer P6.1 read access.
export function masterExample() {
  const input = { contract: 'tsi.master-input/1', synthetic: true, asOf: '2026-12-16', mappings: [], records: [] }
  const dates = { from: '2026-01-01', until: '2026-12-31' }
  function add(tenant, kind, id, name, system, code, links = [], amount = null, unit = null) {
    const ref = { kind, system, space: 'S1', code }
    input.mappings.push({ tenant, ...ref, id, ...dates })
    input.records.push({ tenant, ...ref, version: 1, ...dates, state: 'active', name, amount, unit, links: links.map(r => ({ ...r })) })
    return ref
  }
  for (const tenant of ['O3', 'O8']) {
    const row = (...args) => add(tenant, ...args)
    const org = row('organization', tenant, tenant === 'O3' ? '清川材料' : '映川材料', 'ERP', 'ORG')
    const site = row('site', 'S1', '一厂', 'ERP', 'W-01', [org])
    const line = row('line', 'L1', '一号中试线', 'MES', 'LINE-1', [site])
    const supplier = row('supplier', 'V1', '北岸供应', 'ERP', 'SUP-1', [org])
    const feed = row('material', 'M1', '原料甲', 'ERP', 'MAT-1', [supplier], '1.25', 'kg')
    row('material', 'M1', '留样甲', 'LIMS', 'LAB-7', [supplier], '1250', 'g')
    const feed2 = row('material', 'M2', '原料乙', 'ERP', 'MAT-2', [supplier], '500', 'mL')
    const assets = [], proofs = []
    for (let i = 1; i <= 3; i++) {
      const asset = row('equipment', 'A' + i, '设备 ' + i, 'MES', 'EQ-' + i, [line])
      const alias = row('equipment', 'A' + i, '固定资产 ' + i, 'ERP', 'FA-' + i, [line])
      const proof = row('inspection', 'D' + i, '检验记录 ' + i, 'QMS', 'CERT-' + i, [alias])
      assets.push(asset)
      proofs.push(proof)
    }
    row('project', 'PJ4', '候选线比较', 'ELN', 'P-04', [site, ...assets, ...proofs, feed, feed2])
  }
  const changed = structuredClone(input)
  const find = code => changed.records.find(r => r.tenant === 'O3' && r.code === code)
  changed.records.push(
    { ...find('CERT-1'), version: 2, from: '2026-12-15', state: 'withdrawn' },
    { ...find('LAB-7'), version: 2, from: '2026-12-15', amount: '1250', unit: 'mL' },
    { ...find('MAT-2'), code: 'UNLISTED' })
  const partitions = new Map()
  for (const { tenant, system, space, ...row } of input.records) {
    const key = [tenant, system, space].join('/')
    if (!partitions.has(key)) partitions.set(key, { tenant, system, space, rows: [] })
    partitions.get(key).rows.push(row)
  }
  const grouped = { contract: 'tsi.master-sources/1', synthetic: true, asOf: input.asOf,
    mappings: input.mappings, sources: [...partitions.values()] }
  return { input, changed, grouped: structuredClone(grouped) }
}
