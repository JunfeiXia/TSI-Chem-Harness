// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, createHarness, inject, name } from '../src/dsh/index.mjs'
import { changeSummary } from '../src/change.mjs'
import { projectDemo } from '../src/project.mjs'
import { labBrief, labDemo } from '../src/lab.mjs'
import { pilotBrief, pilotDemo } from '../src/pilot.mjs'
import { impactBrief, impactDemo } from '../src/impact.mjs'
import { challengeIds } from '../src/batch.mjs'
import { trialIds } from '../src/trial.mjs'
import { assistChange } from '../src/core/assistant.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import {
  compareDemoRevisions, compareRoutes, lineageDemo, scaleupDemo, reviewEngineering, reviewPlan, loadPrecedents,
  knowledgeCatalog, rankEvidence, searchKnowledge,
} from '../src/index.mjs'

const scenarios = ['baseline', 'transfer', 'conflict', 'unknown']
const scaleupCases = ['baseline', 'handoff-gap', 'equipment-gap', 'compliance-gap', 'transfer', 'combined']
const lineageCases = ['baseline', 'overdraw', 'merge-mismatch', 'recycle-gap', 'rework-loop',
  'resource-clash', 'transfer', 'combined']
const demoNames = ['tsi_chem_review_demo', 'tsi_chem_review_scaleup', 'tsi_chem_review_lineage',
  'tsi_chem_compare_routes', 'tsi_chem_plan_routes', 'tsi_chem_review_engineering', 'tsi_chem_verify_dossier',
  'tsi_chem_compare_revisions', 'tsi_chem_review_change', 'tsi_chem_assist_change',
  'tsi_chem_rank_evidence', 'tsi_chem_search_knowledge', 'tsi_chem_project_snapshot', 'tsi_chem_lab_handoff',
  'tsi_chem_pilot_review', 'tsi_chem_pilot_impact']
const active = { signal: new AbortController().signal }

function mount(summaryPath) {
  const tools = []
  const original = process.env.TSI_ORD_SUMMARY
  try {
    if (summaryPath === undefined) delete process.env.TSI_ORD_SUMMARY
    else process.env.TSI_ORD_SUMMARY = summaryPath
    apply({ tools: { register: tool => tools.push(tool) } })
    return tools
  } finally {
    if (original === undefined) delete process.env.TSI_ORD_SUMMARY
    else process.env.TSI_ORD_SUMMARY = original
  }
}

function registeredTool(index = 0) {
  const tools = mount()
  assert.deepEqual(tools.map(tool => tool.name), demoNames)
  return tools[index]
}

async function checkPublicBoundary(tool) {
  const { parameters, output } = tool
  const ord = tool.name === 'tsi_chem_review_ord'
  const args = Object.fromEntries(Object.entries(parameters.properties).map(([key, field]) =>
    [key, key === 'query' ? 'EQ-05' : field.enum[key === 'to' ? 1 : 0]]))
  assert.equal(parameters.additionalProperties, false)
  assert.equal(output.schema.additionalProperties, false)
  const value = await tool.execute(args, active)
  assert.deepEqual(Object.keys(value).sort(), [...output.schema.required].sort())
  assert.equal(value.synthetic, !ord)
  assert.equal(value.authorized, false)
  for (const key of ['humanEvaluation', 'simulatedReview']) {
    if (Object.hasOwn(value, key)) assert.equal(value[key], null)
  }
  assert.deepEqual(JSON.parse(output.render(args, value)[0].text), value)

  // A direct host call may bypass JSON schema validation. Never execute a
  // caller's accessors or accept data outside the advertised parameters.
  const trap = () => assert.fail('called application-supplied code')
  const invalid = [
    Object.assign(Object.create({ path: 'sentinel' }), args),
    new Proxy(args, { getPrototypeOf: trap, ownKeys: trap }),
    { ...args, [Symbol('sentinel')]: true },
    ...['bundle', 'root', 'path', 'store', 'journal', 'authorized', 'humanEvaluation', 'simulatedReview']
      .map(key => ({ ...args, [key]: 'sentinel' })),
  ]
  for (const key of Object.keys(args)) {
    invalid.push(Object.defineProperty({ ...args }, key, { enumerable: false }))
    invalid.push(Object.defineProperty({ ...args }, key, { get: trap }))
  }
  for (const input of invalid) {
    await assert.rejects(tool.execute(input, active), error =>
      error instanceof TypeError && !error.message.includes('sentinel'), tool.name)
  }
}

test('all default tools close their top-level contracts and guard raw in-process calls', async () => {
  for (const tool of mount()) await checkPublicBoundary(tool)
})

test('project IDs, previous hashes and withdrawal dates are strings or null, never embedded records', () => {
  const { properties: p } = registeredTool(12).output.schema
  const { step, batch } = p.activities.items.properties
  for (const field of [p.parent, p.request.properties.contractor, p.sources.items.properties.withdrawnOn, step, batch]) {
    assert.deepEqual(field.oneOf, [{ type: 'string' }, { type: 'null' }])
  }
})

test('the package patch mounts the exported Cordis plugin and all built-in review tools', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const patch = readFileSync(new URL('../' + pkg.dsh.bundle.patch, import.meta.url), 'utf8')
  assert.equal(pkg.name, name)
  assert.ok(patch.split(/\r?\n/).some(line => line.trim() === 'name: ' + name))
  assert.deepEqual(inject, ['tools'])
  for (const [index, choices] of [scenarios, scaleupCases, lineageCases].entries()) {
    const tool = registeredTool(index)
    assert.equal(tool.parameters.additionalProperties, false)
    assert.deepEqual(tool.parameters.properties.scenario.enum, choices)
    assert.deepEqual(tool.parameters.required, ['scenario'])
  }
})

test('native rendering and programmatic values preserve the same synthetic report', async () => {
  const tool = registeredTool()
  for (const scenario of scenarios) {
    const args = Object.freeze({ scenario })
    const value = await tool.execute(args, active)
    assert.equal(value.scenario, scenario)
    assert.equal(value.authorized, false)
    assert.equal(value.synthetic, true)
    assert.deepEqual(value, createHarness().demo(scenario))
    assert.deepEqual(tool.output.render(args, value), [{ type: 'text', text: JSON.stringify(value) }])
    assert.deepEqual(JSON.parse(JSON.stringify(value)), value)
  }
})

async function checkReport(tool, run, choices, contract, policy, domains) {
  const schema = tool.output.schema
  assert.equal(schema.properties.contract.const, contract)
  assert.equal(schema.properties.policy.const, policy)
  assert.equal(schema.properties.authorized.const, false)
  assert.equal(schema.properties.synthetic.const, true)
  assert.deepEqual(schema.properties.domains.required, domains)
  assert.equal(schema.properties.domains.additionalProperties, false)
  for (const scenario of choices) {
    const args = Object.freeze({ scenario })
    const value = await tool.execute(args, active)
    assert.deepEqual(value, run(scenario))
    assert.equal(value.scenario, scenario)
    assert.equal(value.contract, contract)
    assert.equal(value.policy, policy)
    assert.equal(value.synthetic, true)
    assert.equal(value.authorized, false)
    assert.ok(schema.required.every(key => Object.hasOwn(value, key)))
    assert.ok(schema.properties.status.enum.includes(value.status))
    assert.deepEqual(Object.keys(value.domains).sort(), [...domains].sort())
    for (const domain of schema.properties.domains.required) {
      assert.ok(schema.properties.status.enum.includes(value.domains[domain]))
    }
    assert.ok(Array.isArray(value.findings) && value.findings.length > 0)
    assert.ok(Array.isArray(value.gaps))
    assert.deepEqual(JSON.parse(tool.output.render(args, value)[0].text), value)
  }
}

test('scale-up reports retain all three assessments and never grant approval', async () => {
  await checkReport(registeredTool(1), scaleupDemo, scaleupCases, 'tsi.scaleup/1',
    'synthetic-pilot/1', ['handoff', 'equipment', 'compliance'])
})

test('lineage reports retain batch, schedule and pilot findings without granting approval', async () => {
  await checkReport(registeredTool(2), lineageDemo, lineageCases, 'tsi.lineage/1',
    'synthetic-lineage/1', ['lineage', 'schedule', 'pilot'])
})

test('route comparison only accepts fixed targets, preferences and sites and preserves the ranking', async () => {
  const tool = registeredTool(3)
  const targets = ['BA', 'EB', 'MS', 'PA']
  const modes = ['balanced', 'cost', 'cycle', 'waste']
  const sites = ['original', 'transfer']
  const { properties, required, additionalProperties } = tool.parameters
  assert.deepEqual(required, ['targetId'])
  assert.equal(additionalProperties, false)
  assert.deepEqual(properties.targetId.enum, targets)
  assert.deepEqual(properties.mode.enum, modes)
  assert.deepEqual(properties.site.enum, sites)
  const options = [{}, { mode: 'cycle' }, { site: 'transfer' },
    ...modes.flatMap(mode => sites.map(site => ({ mode, site })))]
  for (const targetId of targets) {
    for (const choice of options) {
      const args = Object.freeze({ targetId, ...choice })
      const value = await tool.execute(args, active)
      const full = compareRoutes(targetId, choice)
      assert.deepEqual(value, { ...full, routes: full.routes.map(({ findings, evidence, ...rest }) => ({
        ...rest, evidence: evidence.map(({ id, title, ref }) => ({ id, title, ref })),
      })) })
      assert.ok(full.routes.every(r => r.findings.length > 0))
      assert.ok(value.routes.every(r => !Object.hasOwn(r, 'findings') && Array.isArray(r.gaps)))
      assert.equal(value.contract, 'tsi.routes/1')
      assert.equal(value.synthetic, true)
      assert.equal(value.authorized, false)
      assert.equal(value.targetId, targetId)
      assert.ok(value.routes.length > 0)
      assert.ok(value.routes.every(r => r.score === null || Number.isFinite(r.score)))
      assert.ok(value.ranking.every(id => value.routes.some(r => r.id === id && r.score !== null)))
      assert.deepEqual(JSON.parse(tool.output.render(args, value)[0].text), value)
    }
  }
})

test('route comparison rejects untrusted arguments before dispatch and without echoing them', async () => {
  const tool = registeredTool(3)
  for (const args of [null, [], {}, 'BA', { targetId: 'ba' }, { targetId: '../secret' },
    { targetId: 'BA', path: 'secret' }, { targetId: 'BA', site: 'secret' },
    { targetId: 'PA', mode: 'secret' }, { targetId: 'MS', mode: null },
    { targetId: 'EB', authorized: true }, { targetId: 'BA', [Symbol('extra')]: 'secret' },
    { get targetId() { throw new Error('secret') } }, Object.create({ targetId: 'EB' })]) {
    await assert.rejects(tool.execute(args, active), {
      name: 'TypeError', message: 'Expected a built-in targetId and optional mode and site.',
    })
  }
})

test('raw invocations reject non-demo arguments without echoing their contents', async () => {
  for (const [tool, otherCase] of [[registeredTool(), 'combined'], [registeredTool(1), 'overdraw'],
    [registeredTool(2), 'equipment-gap']]) {
    for (const args of [null, [], {}, 'baseline', { scenario: null }, { scenario: '../secret' },
      { scenario: 'baseline', path: 'secret' }, { scenario: 'baseline', authorized: true },
      { get scenario() { throw new Error('secret') } },
      { scenario: otherCase }, Object.create({ scenario: 'baseline' })]) {
      await assert.rejects(tool.execute(args, active), {
        name: 'TypeError', message: 'Expected only a built-in demo scenario.',
      })
    }
  }
})

test('multi-step review only accepts the fixed catalogue and two supply boundaries', async () => {
  const tool = registeredTool(4)
  const index = loadPrecedents(process.env.TSI_ORD_INDEX)
  assert.equal(tool.parameters.additionalProperties, false)
  assert.deepEqual(tool.parameters.required, ['targetId'])
  assert.deepEqual(tool.parameters.properties.supply.enum, ['expand', 'buy-acid'])
  for (const targetId of ['BA', 'EB', 'MS', 'PA']) {
    for (const options of [{}, { supply: 'expand' }, { supply: 'buy-acid' }]) {
      const args = Object.freeze({ targetId, ...options })
      const result = await tool.execute(args, active)
      assert.deepEqual(result, reviewPlan(targetId, options, index))
      assert.equal(result.authorized, false)
      assert.deepEqual(JSON.parse(tool.output.render(args, result)[0].text), result)
    }
  }
  for (const args of [null, [], {}, { targetId: 'other' }, { targetId: 'BA', supply: null },
    { targetId: 'EB', site: 'transfer' }, { targetId: 'BA', path: 'private' },
    { get targetId() { throw new Error('do not call') } }, Object.create({ targetId: 'BA' })]) {
    await assert.rejects(tool.execute(args, active), TypeError)
  }
})

test('engineering summaries preserve dependency, scope and gap decisions across all route combinations', async () => {
  const tool = registeredTool(5)
  const targets = ['BA', 'EB', 'MS', 'PA']
  const supplies = ['expand', 'buy-acid']
  const changes = ['baseline', 'supplier', 'spec', 'requalified']
  const sites = ['original', 'transfer']
  const { properties, required, additionalProperties } = tool.parameters
  assert.deepEqual(required, ['targetId'])
  assert.equal(additionalProperties, false)
  assert.deepEqual(properties.targetId.enum, targets)
  assert.deepEqual(properties.supply.enum, supplies)
  assert.deepEqual(properties.change.enum, changes)
  assert.deepEqual(properties.site.enum, sites)
  const choices = [{}, { change: 'supplier' }, { site: 'transfer' }, { supply: 'buy-acid' }]
  for (const supply of supplies) for (const change of changes) for (const site of sites) {
    choices.push({ supply, change, site })
  }
  for (const targetId of targets) {
    for (const choice of choices) {
      const args = Object.freeze({ targetId, ...choice })
      const value = await tool.execute(args, active)
      const { options, planDigest, digest, eligible, routes } = reviewEngineering(targetId, choice)
      assert.deepEqual(value, {
        contract: 'tsi.engineering/1', synthetic: true, authorized: false,
        targetId, options, planDigest, digest, eligible,
        routes: routes.map(({ id, name, status, domains, steps, gaps, digest }) => {
          const priority = gaps.length <= 8 ? gaps :
            [...gaps.filter(g => g.status === 'BLOCK'), ...gaps.filter(g => g.status !== 'BLOCK')]
          assert.ok(priority.slice(8).every(g => g.status !== 'BLOCK'), 'A catalogue conflict would be hidden')
          return {
            id, name, status, domains, digest,
            steps: steps.map(({ id, name, local, chain, dependsOn }) => ({ id, name, local, chain, dependsOn })),
            gaps: priority.slice(0, 8).map(({ id, domain, step, status, reason, owner, action, refs }) =>
              ({ id, domain, step, status, reason, owner, action, refs })),
            remainingGaps: Math.max(0, gaps.length - 8),
          }
        }),
      })
      assert.deepEqual(JSON.parse(tool.output.render(args, value)[0].text), value)
    }
  }
})

test('engineering review rejects paths, overrides and invalid enum values without reading or echoing them', async () => {
  const tool = registeredTool(5)
  const valid = { targetId: 'BA' }
  for (const args of [null, [], {}, 'BA', { targetId: '../secret' }, { change: 'supplier' },
    { ...valid, site: 'secret' }, { ...valid, supply: 'secret' }, { ...valid, change: 'secret' },
    { ...valid, supply: null }, { ...valid, site: undefined }, { ...valid, change: ['spec'] },
    { ...valid, path: 'secret' }, { ...valid, index: 'secret' }, { ...valid, authorized: true },
    { ...valid, records: [] }, { ...valid, mode: 'cost' }, { ...valid, [Symbol('extra')]: 'secret' },
    { get targetId() { throw new Error('secret') } }, { ...valid, get site() { throw new Error('secret') } },
    Object.create(valid), Object.assign(Object.create({ change: 'supplier' }), valid)]) {
    await assert.rejects(tool.execute(args, active), {
      name: 'TypeError', message: 'Expected a built-in targetId and optional supply, change and site.',
    })
  }
})

test('all 20 directed demo comparisons expose field names, impact and open findings without dossier values', async () => {
  const tool = registeredTool(7)
  const ids = ['R1', 'R2', 'R3', 'R4', 'R5']
  assert.deepEqual(tool.parameters.required, ['from', 'to'])
  assert.equal(tool.parameters.additionalProperties, false)
  for (const key of ['from', 'to']) assert.deepEqual(tool.parameters.properties[key].enum, ids)
  const schema = tool.output.schema
  assert.equal(schema.additionalProperties, false)
  assert.equal(schema.properties.authorized.const, false)
  assert.equal(schema.properties.synthetic.const, true)
  for (const from of ids) for (const to of ids) {
    if (from === to) continue
    const args = Object.freeze({ from, to })
    const result = await tool.execute(args, active)
    const full = compareDemoRevisions(from, to)
    const { scopes: leftScopes, ...before } = full.before
    const { scopes: rightScopes, ...after } = full.after
    assert.deepEqual(result, {
      contract: 'tsi.revision-diff/1', dossierId: 'E1', synthetic: true, authorized: false, from, to,
      before, after,
      changes: full.changes.map(({ table, ref, kind, fields }) => ({
        table, ref, kind, fields: fields.map(f => f.key),
      })),
      directSteps: full.directSteps, downstreamSteps: full.downstreamSteps, affectedSteps: full.affectedSteps,
      globalChanged: full.globalChanged,
      resolved: full.findings.filter(f => f.kind === 'changed' && f.before.status !== 'PASS' &&
        f.after.status === 'PASS').map(f => f.id),
      unresolved: full.unresolved,
    })
    assert.deepEqual(Object.keys(result).sort(), [...schema.required].sort())
    assert.deepEqual(JSON.parse(tool.output.render(args, result)[0].text), result)
  }
})

test('revision comparisons reject equal IDs, local data and invalid raw arguments without echoing them', async () => {
  const tool = registeredTool(7)
  const valid = { from: 'R1', to: 'R2' }
  for (const args of [null, [], {}, 'R1', { from: 'R1' }, { to: 'R2' }, { from: 'R1', to: 'R1' },
    { from: 'R1', to: 'R6' }, { from: 'r1', to: 'R2' }, { from: ['R1'], to: 'R2' },
    { from: '../secret', to: 'R2' }, { from: 'R1', to: '../secret' },
    { ...valid, path: 'secret' }, { ...valid, tables: {} }, { ...valid, authorized: true },
    Object.create(valid), { ...valid, [Symbol('secret')]: 1 },
    { ...valid, get from() { throw new Error('secret') } }, { ...valid, get to() { throw new Error('secret') } }]) {
    await assert.rejects(tool.execute(args, active), {
      name: 'TypeError', message: 'Expected two different built-in revision IDs.',
    })
  }
})

test('assistant serves only grounded local briefs for the frozen public challenge IDs', async () => {
  const tool = registeredTool(9)
  assert.deepEqual(tool.parameters.required, ['caseId'])
  const ids = [...challengeIds(), ...trialIds()]
  assert.deepEqual(tool.parameters.properties.caseId.enum, ids)
  assert.equal(tool.parameters.additionalProperties, false)
  for (const caseId of ids) {
    const result = await tool.execute({ caseId }, active)
    assert.equal(result.authorized, false)
    assert.equal(result.mode, 'local')
    assert.equal(result.source, 'local')
    assert.deepEqual(Object.keys(result).sort(), tool.output.schema.required.toSorted())
    assert.deepEqual(JSON.parse(tool.output.render({ caseId }, result)[0].text), assistChange(caseId))
    assert.doesNotMatch(JSON.stringify(result), /"expected"|"reviewer"|"opinion"|"secret"|"binding"/)
  }
  for (const invalid of [null, [], {}, 'K001', { caseId: '../private' }, { caseId: ['K001'] },
    { caseId: 'K073' }, { caseId: 'k001' }, { get caseId() { throw new Error('private') } },
    ...['path', 'url', 'prompt', 'expected', 'live', 'status', 'vote', 'authorized'].map(k => ({ caseId: 'K001', [k]: true }))]) {
    await assert.rejects(tool.execute(invalid, active), /Expected one public/)
  }
  await assert.rejects(tool.execute({ caseId: 'K001' }, { signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('evidence ranking exposes five public leads and the full local report digest for each K and T case', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network'))
  const tool = registeredTool(10)
  const ids = [...challengeIds(), ...trialIds()]
  const catalog = knowledgeCatalog()
  const cards = new Set(catalog.cards.map(c => c.id))
  assert.deepEqual(tool.parameters.required, ['caseId'])
  assert.deepEqual(tool.parameters.properties.caseId.enum, ids)
  assert.equal(tool.parameters.additionalProperties, false)
  const schema = tool.output.schema
  assert.equal(schema.additionalProperties, false)
  assert.equal(schema.properties.top.items.additionalProperties, false)
  for (const caseId of ids) {
    const args = Object.freeze({ caseId })
    const result = await tool.execute(args, active)
    const { digest, ...report } = rankEvidence(caseId)
    assert.equal(digest, fingerprint(report))
    assert.deepEqual(result, {
      synthetic: true, authorized: false, caseId, status: report.status, blocks: report.blocks,
      unresolved: report.unresolved, digest, knowledgeDigest: catalog.digest,
        top: report.ranked.slice(0, 5).map(({ ref, table, kind, score, linkScore, domain, diversityPenalty, reasons, direct, cards, focusScore, anchors }) =>
          ({ ref, table, kind, score, linkScore, domain, diversityPenalty, reasons, direct, cards, focusScore, anchors }))
    })
    assert.deepEqual(Object.keys(result).sort(), schema.required.toSorted())
    assert.equal(result.top.length, 5)
    for (const row of result.top) {
      assert.deepEqual(Object.keys(row).sort(), schema.properties.top.items.required.toSorted())
      assert.ok(row.cards.every(id => cards.has(id)))
    }
    assert.deepEqual(JSON.parse(tool.output.render(args, result)[0].text), result)
    assert.doesNotMatch(JSON.stringify(result), /"expected"|"tables"|"reviewer"|"opinion"|"prompt"|"checks"/)
  }
  assert.equal(network.mock.callCount(), 0)
})

test('knowledge lookup returns bounded local card summaries with a reproducible catalog digest', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network'))
  const tool = registeredTool(11)
  const domains = ['all', 'process', 'equipment', 'material', 'quality', 'compliance']
  assert.deepEqual(tool.parameters.properties.domain.enum, domains)
  assert.deepEqual(tool.parameters.required, ['domain', 'query'])
  assert.equal(tool.parameters.additionalProperties, false)
  const schema = tool.output.schema
  assert.equal(schema.additionalProperties, false)
  assert.equal(schema.properties.matches.items.additionalProperties, false)
  const { digest, ...catalog } = knowledgeCatalog()
  assert.equal(digest, fingerprint(catalog))
  for (const [domain, query] of [...domains.map(d => [d, '']), ['all', '检验过期'], ['equipment', 'inspection expiry'],
    ['quality', 'EQ-05'], ['all', '../secret'], ['all', 'x'.repeat(120)], ...catalog.cards.map(c => ['all', c.id])]) {
    const args = Object.freeze({ domain, query })
    const result = await tool.execute(args, active)
    const hits = searchKnowledge({ query, domain: domain === 'all' ? '' : domain, limit: 5 })
    assert.deepEqual(result, {
      synthetic: true, authorized: false, version: catalog.version, knowledgeDigest: digest,
      asOf: catalog.asOf, trust: catalog.trust,
      matches: hits.map(({ id, domain, title, summary, steps, limits, source, tables,
        version, validFrom, validUntil, sourceDigest, fields }) =>
        ({ id, domain, title, summary, steps, limits, source, tables,
          version, validFrom, validUntil, sourceDigest, fields }))
    })
    assert.deepEqual(Object.keys(result).sort(), schema.required.toSorted())
    assert.ok(result.matches.length <= 5)
    for (const row of result.matches) {
      assert.deepEqual(Object.keys(row).sort(), schema.properties.matches.items.required.toSorted())
    }
    assert.deepEqual(JSON.parse(tool.output.render(args, result)[0].text), result)
    if (query === '../secret' || query === 'EQ-05' && domain === 'quality') assert.deepEqual(result.matches, [])
    if (!query) assert.equal(result.matches.length, 5)
  }
  assert.equal(network.mock.callCount(), 0)
})

test('evidence tools reject uploads, overrides and invalid inputs without dispatching caller code', async () => {
  const rank = registeredTool(10)
  const search = registeredTool(11)
  const trap = () => assert.fail('executed caller code')
  for (const [tool, valid] of [[rank, { caseId: 'T001' }], [search, { domain: 'all', query: 'EQ-01' }]]) {
    const first = Object.keys(valid)[0]
    for (const args of [null, [], {}, 'secret', Object.create(valid), new Proxy(valid, { ownKeys: trap }),
      Object.defineProperty({ ...valid }, first, { get: trap }),
      Object.defineProperty({ ...valid }, first, { enumerable: false }), { ...valid, [Symbol('secret')]: true },
      ...['tables', 'path', 'url', 'prompt', 'live', 'expected', 'reviewer', 'authorized', 'limit']
        .map(key => ({ ...valid, [key]: 'secret' }))]) {
      await assert.rejects(tool.execute(args, active), { name: 'TypeError', message: 'Invalid public evidence query' })
    }
    await assert.rejects(tool.execute(valid, { signal: AbortSignal.abort() }), { name: 'AbortError' })
  }
  for (const caseId of ['K000', 'K073', 'T000', 'T055', 't001', '../secret', ['T001'], null]) {
    await assert.rejects(rank.execute({ caseId }, active), /^(RangeError: Unknown public (exercise|trial)|TypeError: Invalid public evidence query)$/)
  }
  for (const args of [{ domain: 'secret', query: 'EQ-02' }, { domain: 'all', query: 'x'.repeat(121) },
    { domain: 'all', query: ['secret'] }, { domain: 'all' }, { query: 'QA-01' }]) {
    await assert.rejects(search.execute(args, active), error => error instanceof TypeError && !error.message.includes('secret'))
  }
})

test('six change scenarios expose review summaries only, including dispute and closure', async () => {
  const tool = registeredTool(8)
  const choices = ['supplier', 'supplement', 'dispute', 'closed', 'overdraw', 'line']
  const roles = ['research', 'process', 'equipment', 'quality', 'ehs', 'procurement']
  assert.deepEqual(tool.parameters.required, ['scenario'])
  assert.deepEqual(tool.parameters.properties.scenario.enum, choices)
  assert.equal(tool.parameters.additionalProperties, false)
  const schema = tool.output.schema
  const keys = ['contract', 'scenario', 'synthetic', 'authorized', 'stage', 'from', 'to', 'pendingRoles',
    'retained', 'recheck', 'unresolved', 'independent', 'canClose'].sort()
  assert.deepEqual([...schema.required].sort(), keys)
  assert.deepEqual(Object.keys(schema.properties).sort(), keys)
  assert.equal(schema.additionalProperties, false)
  assert.deepEqual(schema.properties.pendingRoles.items.enum, roles)
  assert.equal(schema.properties.authorized.const, false)
  assert.equal(schema.properties.synthetic.const, true)
  for (const scenario of choices) {
    const args = Object.freeze({ scenario })
    const result = await tool.execute(args, active)
    assert.deepEqual(Object.keys(result).sort(), keys)
    assert.deepEqual(result, changeSummary(scenario))
    assert.deepEqual(JSON.parse(tool.output.render(args, result)[0].text), result)
    assert.equal(result.contract, 'tsi.change-summary/1')
    assert.equal(result.scenario, scenario)
    assert.equal(result.synthetic, true)
    assert.equal(result.authorized, false)
    assert.ok(schema.properties.stage.enum.includes(result.stage))
    assert.ok(schema.properties.independent.enum.includes(result.independent))
    assert.ok(result.pendingRoles.every(role => roles.includes(role)))
    assert.equal(new Set(result.pendingRoles).size, result.pendingRoles.length)
    assert.ok(result.unresolved.every(id => typeof id === 'string' && id.length > 0))
    assert.equal(typeof result.canClose, 'boolean')
    for (const n of [result.from, result.to]) assert.ok(Number.isSafeInteger(n) && n > 0)
    for (const n of [result.retained, result.recheck]) assert.ok(Number.isSafeInteger(n) && n >= 0)
    if (scenario === 'closed') assert.equal(result.stage, 'CLOSED')
    if (scenario === 'dispute') assert.equal(result.independent, 'DISPUTED')
    if (scenario === 'overdraw' || scenario === 'line') {
      assert.ok(result.unresolved.includes('balance.allocation.B1'))
      assert.equal(result.canClose, false)
    }
  }
})

test('change summaries reject local inputs, identities, votes and closure commands before dispatch', async () => {
  const tool = registeredTool(8)
  const valid = { scenario: 'supplier' }
  const invalid = [null, [], {}, 'supplier', { scenario: '../secret' }, { scenario: 'SUPPLIER' },
    { scenario: ['supplier'] }, { scenario: null }, Object.create(valid), Object.assign(Object.create({}), valid),
    { get scenario() { throw new Error('secret') } }, { ...valid, [Symbol('secret')]: 1 },
    Object.defineProperty({ ...valid }, 'hidden', { value: true })]
  for (const key of ['path', 'vote', 'reviewer', 'role', 'from', 'to', 'close', 'authorized']) {
    invalid.push({ ...valid, [key]: 'secret' })
  }
  for (const args of invalid) {
    await assert.rejects(tool.execute(args, active), {
      name: 'TypeError', message: 'Expected a built-in change scenario.',
    })
  }
  await assert.rejects(tool.execute(valid, { signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('project tool returns the selected PJ1 summary with no local dossier or evaluation data', async () => {
  const tool = registeredTool(12)
  assert.deepEqual(tool.parameters, {
    type: 'object', additionalProperties: false, required: ['version'],
    properties: { version: { type: 'integer', enum: [1, 2, 3] } },
  })
  const { schema } = tool.output
  assert.equal(schema.additionalProperties, false)
  assert.equal(schema.properties.projectId.const, 'PJ1')
  const { snapshots } = structuredClone(projectDemo())
  assert.deepEqual(snapshots.map(s => s.version), [1, 2, 3])
  for (const snapshot of snapshots) {
    const args = Object.freeze({ version: snapshot.version })
    const value = await tool.execute(args, active)
    assert.deepEqual(value, snapshot)
    assert.equal(value.contract, 'tsi.project-summary/1')
    assert.equal(value.synthetic, true)
    assert.equal(value.authorized, false)
    assert.equal(value.humanEvaluation, null)
    assert.equal(value.simulatedReview, null)
    assert.deepEqual(Object.keys(value).sort(), [...schema.required].sort())
    assert.ok(value.sources.every(source => !Object.hasOwn(source, 'content')))
    assert.deepEqual(Object.keys(value.request.dossier).sort(), ['hash', 'id', 'version'])
    assert.deepEqual(JSON.parse(tool.output.render(args, value)[0].text), value)
    value.activities.length = 0
    assert.deepEqual(await tool.execute(args, active), snapshot)
  }
})

test('project tool refuses local paths, user projects, writes and malformed versions before dispatch', async () => {
  const tool = registeredTool(12)
  const valid = { version: 1 }
  const trap = () => assert.fail('executed caller code')
  for (const args of [null, [], {}, '1', Object.create(valid), Object.assign(Object.create({}), valid),
    new Proxy(valid, { getPrototypeOf: trap }), Object.defineProperty({}, 'version', { get: trap, enumerable: true }),
    Object.defineProperty({}, 'version', { value: 1 }), { ...valid, [Symbol('secret')]: true },
    ...['1', 'secret', 0, 4, 1.5, true, [1], null, undefined, NaN].map(version => ({ version })),
    ...['projectId', 'store', 'path', 'input', 'parent', 'authorized', 'save', 'humanEvaluation', 'simulatedReview']
      .map(key => ({ ...valid, [key]: 'secret' }))]) {
    await assert.rejects(tool.execute(args, active), { name: 'TypeError', message: 'Expected a public project version.' })
  }
  await assert.rejects(tool.execute(valid, { signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('lab handoff exposes compact public evidence and suppresses insufficient statistics', async () => {
  const tool = registeredTool(13)
  const ids = ['LAB1', 'LAB2', 'LAB3']
  assert.deepEqual(tool.parameters, {
    type: 'object', additionalProperties: false, required: ['caseId'],
    properties: { caseId: { type: 'string', enum: ids } },
  })
  const { schema } = tool.output
  for (const caseId of ids) {
    const args = Object.freeze({ caseId })
    const report = labDemo(caseId)
    const expected = structuredClone(labBrief(caseId))
    assert.equal(expected.digest, report.digest)
    assert.deepEqual(expected.comparison, report.comparison)
    assert.deepEqual(expected.handoff, report.handoff)
    assert.deepEqual(expected.batches, report.batches.map(({ id, outcome, value, reasons, sources }) =>
      ({ id, outcome, value, reasons, sources })))
    const value = await tool.execute(args, active)
    assert.deepEqual(value, expected)
    assert.equal(value.caseId, caseId)
    assert.equal(value.contract, 'tsi.lab-brief/1')
    assert.equal(value.synthetic, true)
    assert.equal(value.authorized, false)
    assert.equal(value.humanEvaluation, null)
    assert.equal(value.simulatedReview, null)
    assert.match(value.digest, /^[a-f0-9]{64}$/)
    for (const [object, shape] of [[value, schema], [value.target, schema.properties.target],
      [value.handoff, schema.properties.handoff], [value.comparison, schema.properties.comparison],
      ...value.batches.map(b => [b, schema.properties.batches.items])]) {
      assert.equal(shape.additionalProperties, false)
      assert.deepEqual(Object.keys(object).sort(), [...shape.required].sort())
    }
    const { comparison, batches } = value
    const insufficient = caseId === 'LAB3'
    assert.equal(comparison.status, insufficient ? 'INSUFFICIENT' : 'COMPARABLE')
    assert.equal(comparison.count < 2, insufficient)
    for (const metric of ['min', 'max', 'mean']) {
      if (insufficient) assert.equal(comparison[metric], null)
      else assert.equal(typeof comparison[metric], 'string')
    }
    assert.equal(comparison.count, batches.filter(b => b.value !== null).length)
    for (const b of batches) {
      if (b.outcome !== 'observed') assert.equal(b.value, null)
      if (b.value === null) assert.ok(b.reasons.length)
    }
    assert.deepEqual(JSON.parse(tool.output.render(args, value)[0].text), expected)
    batches.length = 0
    assert.deepEqual(await tool.execute(args, active), expected)
  }
})

test('lab handoff refuses arbitrary routes, project identifiers and storage arguments', async () => {
  const tool = registeredTool(13)
  const valid = { caseId: 'LAB1' }
  const trap = () => assert.fail('executed caller code')
  for (const args of [null, [], {}, 'LAB1', Object.create(valid), Object.assign(Object.create({}), valid),
    new Proxy(valid, { getPrototypeOf: trap }), Object.defineProperty({}, 'caseId', { get: trap, enumerable: true }),
    Object.defineProperty({}, 'caseId', { value: 'LAB1' }), { ...valid, [Symbol('secret')]: true },
    ...['LAB0', 'LAB4', 'LAB1 ', 'lab1', 'PJ3', '../LAB1', 1, ['LAB1'], null, undefined].map(caseId => ({ caseId })),
    ...['path', 'projectId', 'requestId', 'store', 'route', 'samples', 'input', 'authorized', 'humanEvaluation']
      .map(key => ({ ...valid, [key]: 'secret' }))]) {
    await assert.rejects(tool.execute(args, active), { name: 'TypeError', message: 'Expected one public lab case.' })
  }
  await assert.rejects(tool.execute(valid, { signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('pilot tool retains six domain verdicts and only unresolved evidence references', async () => {
  const tool = registeredTool(14)
  const cases = { PIL1: 'REVIEWABLE', PIL2: 'NEEDS_REVIEW', PIL3: 'CONFLICT' }
  assert.deepEqual(tool.parameters, {
    type: 'object', additionalProperties: false, required: ['caseId'],
    properties: { caseId: { type: 'string', enum: Object.keys(cases) } },
  })
  const { schema } = tool.output
  for (const [caseId, status] of Object.entries(cases)) {
    const args = Object.freeze({ caseId })
    const expected = structuredClone(pilotBrief(caseId))
    const report = pilotDemo(caseId)
    const result = await tool.execute(args, active)
    assert.deepEqual(result, expected)
    assert.equal(result.caseId, caseId)
    assert.equal(result.contract, 'tsi.pilot-brief/1')
    assert.equal(result.synthetic, true)
    assert.equal(result.authorized, false)
    assert.equal(result.humanEvaluation, null)
    assert.equal(result.simulatedReview, null)
    assert.match(result.digest, /^[a-f0-9]{64}$/)
    assert.equal(result.digest, report.digest)
    assert.equal(result.status, status)
    assert.equal(result.status, report.status)
    assert.deepEqual(result.domains, report.domains)
    assert.equal(result.projectId, report.projectId)
    assert.equal(result.requestId, report.request.id)
    assert.equal(result.site, report.request.site)
    assert.equal(result.line, report.request.line)
    assert.equal(result.labVersion, report.lab.version)
    assert.equal(result.dossierVersion, report.dossier.version)
    const unresolved = report.findings.filter(f => f.status !== 'PASS')
      .map(({ id, domain, status, reason, refs }) => ({ id, domain, status, reason, refs }))
    assert.deepEqual(result.unresolved, unresolved)
    assert.deepEqual(Object.keys(result.domains).sort(),
      ['compliance', 'equipment', 'handoff', 'quality', 'schedule', 'supply'])
    assert.equal(result.unresolved.length === 0, status === 'REVIEWABLE')
    assert.equal(result.unresolved.some(f => f.status === 'BLOCK'), status === 'CONFLICT')
    for (const row of result.unresolved) {
      assert.ok(Object.hasOwn(result.domains, row.domain))
      assert.notEqual(result.domains[row.domain], 'REVIEWABLE')
      assert.ok(['BLOCK', 'UNKNOWN', 'CONDITIONAL'].includes(row.status))
      assert.ok(row.refs.every(ref => typeof ref === 'string'))
    }
    for (const [object, shape] of [[result, schema], [result.domains, schema.properties.domains],
      ...result.unresolved.map(row => [row, schema.properties.unresolved.items])]) {
      assert.equal(shape.additionalProperties, false)
      assert.deepEqual(Object.keys(object).sort(), [...shape.required].sort())
    }
    assert.deepEqual(JSON.parse(tool.output.render(args, result)[0].text), expected)
    result.domains.handoff = 'tampered'
    result.unresolved.length = 0
    assert.deepEqual(await tool.execute(args, active), expected)
  }
})

test('impact tool traces changed steps and non-clear checks across five published revision pairs', async () => {
  const tool = registeredTool(15)
  const ids = ['IMP1', 'IMP2', 'IMP3', 'IMP4', 'IMP5']
  const statuses = ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT', 'REVIEWABLE', 'NEEDS_REVIEW', 'REVIEWABLE']
  assert.deepEqual(tool.parameters, {
    type: 'object', additionalProperties: false, required: ['caseId'],
    properties: { caseId: { type: 'string', enum: ids } },
  })
  const { schema } = tool.output
  for (const [i, caseId] of ids.entries()) {
    const args = Object.freeze({ caseId })
    const report = impactDemo(caseId)
    const expected = structuredClone(impactBrief(caseId))
    const result = await tool.execute(args, active)
    assert.deepEqual(result, expected)
    assert.equal(result.contract, 'tsi.impact-brief/1')
    assert.equal(result.caseId, caseId)
    assert.equal(result.projectId, 'PJ4')
    assert.equal(result.synthetic, true)
    assert.equal(result.authorized, false)
    assert.equal(result.humanEvaluation, null)
    assert.equal(result.simulatedReview, null)
    assert.match(result.digest, /^[a-f0-9]{64}$/)
    assert.equal(result.digest, report.digest)
    assert.deepEqual([result.from, result.to], [i + 2, i + 3])
    assert.deepEqual([result.beforeStatus, result.afterStatus], statuses.slice(i, i + 2))
    for (const [version, status, snapshot] of [[result.from, result.beforeStatus, report.before],
      [result.to, result.afterStatus, report.after]]) {
      assert.equal(version, snapshot.version)
      assert.equal(status, snapshot.status)
    }
    assert.deepEqual(result.directSteps, report.directSteps)
    assert.deepEqual(result.downstreamSteps, report.downstreamSteps)
    assert.ok(result.downstreamSteps.every(step => !result.directSteps.includes(step)))
    if (caseId === 'IMP4' || caseId === 'IMP5') {
      assert.deepEqual(result.directSteps, ['T2'])
      assert.deepEqual(result.downstreamSteps, ['T3'])
      assert.equal(result.issues.length, 4)
      assert.equal(result.gaps[caseId === 'IMP4' ? 'opened' : 'resolved'], 4)
    }
    for (const [counts, key] of [[result.gaps, 'gap'], [result.evidence, 'disposition']]) {
      for (const [name, count] of Object.entries(counts)) {
        assert.equal(count, report.checks.filter(check => check[key] === name).length)
      }
      assert.equal(Object.values(counts).reduce((sum, n) => sum + n, 0), report.checks.length)
    }
    assert.deepEqual(result.issues, report.checks.filter(check => check.gap !== 'clear')
      .map(({ id, domain, gap, before, after }) => ({
        id, domain, gap, beforeStatus: before?.status ?? null, afterStatus: after?.status ?? null,
        refs: [...new Set([...(before?.refs ?? []), ...(after?.refs ?? [])])],
      })))
    for (const [object, shape] of [[result, schema], [result.gaps, schema.properties.gaps],
      [result.evidence, schema.properties.evidence], ...result.issues.map(row => [row, schema.properties.issues.items])]) {
      assert.equal(shape.additionalProperties, false)
      assert.deepEqual(Object.keys(object).sort(), [...shape.required].sort())
    }
    assert.deepEqual(JSON.parse(tool.output.render(args, result)[0].text), expected)
    result.gaps.opened = -1
    result.directSteps.push('extra')
    result.issues.length = 0
    assert.deepEqual(await tool.execute(args, active), expected)
  }
})

for (const [kind, index, id, rejected] of [
  ['pilot', 14, 'PIL1', ['PIL0', 'PIL4', 'IMP1']],
  ['impact', 15, 'IMP1', ['IMP0', 'IMP6', 'PIL1']],
]) {
  test(`${kind} tool accepts only one published ID and refuses project, version or archive data`, async () => {
    const tool = registeredTool(index)
    const valid = { caseId: id }
    const trap = () => assert.fail('executed caller code')
    for (const args of [null, [], {}, id, Object.create(valid), Object.assign(Object.create({}), valid),
      new Proxy(valid, { getPrototypeOf: trap }), Object.defineProperty({}, 'caseId', { get: trap, enumerable: true }),
      Object.defineProperty({}, 'caseId', { value: id }), { ...valid, [Symbol('extra')]: true },
      ...[...rejected, id + ' ', id.toLowerCase(), 'LAB1', '../' + id, 1, [id], null, undefined].map(caseId => ({ caseId })),
      ...['from', 'to', 'before', 'after', 'path', 'store', 'projectId', 'requestId', 'sources', 'line', 'pilot',
        'input', 'labVersion', 'dossierVersion', 'authorized', 'humanEvaluation', 'simulatedReview']
        .map(key => ({ ...valid, [key]: 'extra' }))]) {
      await assert.rejects(tool.execute(args, active), { name: 'TypeError', message: `Expected one public ${kind} case.` })
    }
    await assert.rejects(tool.execute(valid, { signal: AbortSignal.abort() }), { name: 'AbortError' })
  })
}

test('cancelled calls do not dispatch', async () => {
  for (const tool of mount()) {
    const args = tool.parameters.properties.targetId ? { targetId: 'BA' } : { scenario: 'baseline' }
    await assert.rejects(tool.execute(args, { signal: AbortSignal.abort() }), { name: 'AbortError' })
  }
})

test('untrusted, missing or oversized summaries disable only ORD and keep host paths private', t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const dir = mkdtempSync(join(tmpdir(), 'tsi-summary-'))
  const invalid = ['relative-secret.json', dir, join(dir, 'missing-secret.json')]
  for (const data of ['', 'not json', 'x'.repeat(32 * 1024 + 1),
    JSON.stringify({ contract: 'tsi.ord.summary/1', counts: { rows: 750 }, synthetic: false, authorized: false })]) {
    const path = join(dir, 'secret-' + invalid.length + '.json')
    writeFileSync(path, data)
    t.after(() => unlinkSync(path))
    invalid.push(path)
  }
  t.after(() => rmdirSync(dir))
  for (const path of invalid) {
    assert.deepEqual(mount(path).map(tool => tool.name), demoNames)
  }
  assert.equal(warn.mock.callCount(), invalid.length)
  for (const call of warn.mock.calls) {
    assert.deepEqual(call.arguments, ['TSI ORD summary unavailable or unverified. ORD tool disabled.'])
  }
})

const summaryPath = process.env.TSI_ORD_SUMMARY
test('verified external ORD summary is loaded once and exposed without tool arguments',
  { skip: !summaryPath && 'Set TSI_ORD_SUMMARY to the local output of the pinned ORD import' }, async t => {
    const expected = JSON.parse(readFileSync(summaryPath, 'utf8'))
    const dir = mkdtempSync(join(tmpdir(), 'tsi-verified-'))
    t.after(() => rmdirSync(dir))
    const copy = join(dir, 'summary.json')
    writeFileSync(copy, readFileSync(summaryPath))
    const tools = mount(copy)
    unlinkSync(copy)
    assert.deepEqual(tools.map(tool => tool.name), [...demoNames, 'tsi_chem_review_ord'])
    assert.deepEqual(await tools[8].execute({ scenario: 'dispute' }, active), changeSummary('dispute'))
    const diff = await tools[7].execute({ from: 'R2', to: 'R3' }, active)
    assert.equal(diff.authorized, false)
    assert.equal(diff.resolved.length, 4)
    assert.deepEqual(diff.unresolved, [])
    assert.deepEqual(await tools[1].execute({ scenario: 'transfer' }, active), scaleupDemo('transfer'))
    assert.deepEqual(await tools[2].execute({ scenario: 'transfer' }, active), lineageDemo('transfer'))
    const routes = await tools[3].execute({ targetId: 'BA' }, active)
    assert.deepEqual(routes.ranking, compareRoutes('BA').ranking)
    assert.ok(routes.routes.every(r => !Object.hasOwn(r, 'findings')))
    const tool = tools.at(-1)
    await checkPublicBoundary(tool)
    const value = await tool.execute({}, active)
    assert.deepEqual(value, expected)
    assert.equal(value.synthetic, false)
    assert.equal(value.authorized, false)
    assert.equal(value.counts.rows, 750)
    assert.deepEqual(JSON.parse(tool.output.render({}, value)[0].text), expected)
    value.counts.rows = 1
    assert.deepEqual(await tool.execute({}, active), expected)
    for (const args of [null, [], 'secret', { path: 'secret' }, { row: 3 }]) {
      await assert.rejects(tool.execute(args, active), {
        name: 'TypeError', message: 'Expected an empty argument object.',
      })
    }
    await assert.rejects(tool.execute({}, { signal: AbortSignal.abort() }), { name: 'AbortError' })
  })
