// SPDX-License-Identifier: Apache-2.0
import { trialIds } from '../trial.mjs'
import { registerEvidence } from './evidence.mjs'
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { types } from 'node:util'
import { projectDemo } from '../project.mjs'
import { labBrief, labCaseIds } from '../lab.mjs'
import { pilotBrief, pilotCaseIds } from '../pilot.mjs'
import { impactBrief, impactCaseIds } from '../impact.mjs'
import { changeScenarios, changeSummary } from '../change.mjs'
import { challengeIds } from '../batch.mjs'
import { assistChange } from '../core/assistant.mjs'
import { reviewRoles } from '../core/review-scope.mjs'
import { createHarness } from '../harness.mjs'
import { scenarios } from '../providers/synthetic.mjs'
import { scaleupScenarios } from '../providers/scaleup.mjs'
import { scaleupDemo } from '../scaleup.mjs'
import { lineageScenarios } from '../providers/lineage.mjs'
import { lineageDemo } from '../lineage.mjs'
import { compareRoutes, routeModes, routeSites, targetIds } from '../chem.mjs'
import { planSupplies } from '../core/planner.mjs'
import { loadPrecedents } from '../core/precedents.mjs'
import { reviewPlan } from '../planning.mjs'
import { engineeringChanges, reviewEngineering } from '../engineering.mjs'
import { verificationIds, verificationDemo } from '../verification.mjs'
import { compareDemoRevisions, revisionIds } from '../dossier.mjs'

export { createHarness }
export const name = 'tsi-chem-harness'
export const inject = ['tools']

// Only a reviewed summary of the fixed public dataset can be exposed to DSH.
// Update alongside the offline importer and re-run the opt-in integration test.
const summaryDigest = '538fec40c0433753699311b5b1812177aaedb528f010d190b926815369ff892d'
const maxBytes = 32 * 1024

function readSummary(path) {
  if (!isAbsolute(path) || !lstatSync(path).isFile()) return
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || !stat.size || stat.size > maxBytes) return
    const bytes = Buffer.alloc(stat.size + 1)
    if (readSync(fd, bytes) !== stat.size) return
    const data = bytes.subarray(0, stat.size)
    if (createHash('sha256').update(data).digest('hex') !== summaryDigest) return
    const summary = JSON.parse(data.toString('utf8'))
    if (summary?.contract === 'tsi.ord.summary/1' && summary.synthetic === false &&
        summary.authorized === false && summary.counts?.rows === 750) return summary
  } finally {
    closeSync(fd)
  }
}

function registerSummary(ctx, path) {
  if (!path) return
  let summary
  try {
    summary = readSummary(path)
  } catch {
    // File errors may contain private host paths. Never forward them to a tool.
  }
  if (!summary) {
    console.warn('TSI ORD summary unavailable or unverified. ORD tool disabled.')
    return
  }
  ctx.tools.register({
    name: 'tsi_chem_review_ord',
    description: 'Review data quality counts from the fixed public ORD dataset. Read-only summary, no arguments or operational approval.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: closed({
        contract: { type: 'string', const: 'tsi.ord.summary/1' },
        synthetic: { type: 'boolean', const: false },
        authorized: { type: 'boolean', const: false },
        counts: closed({
          rows: { type: 'integer', const: 750 }, materials: { type: 'integer' }, normalized: { type: 'integer' },
          products: { type: 'integer' }, rejected: { type: 'integer' },
        }),
        scope: { type: 'string' }, interpretation: { type: 'array', items: { type: 'string' } },
        source: { type: 'object' }, duplicates: { type: 'object' }, issues: { type: 'object' },
        measurement_counts: { type: 'object' },
      }),
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value) }]
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      if (!plainArgs(args) || Reflect.ownKeys(args).length) {
        throw new TypeError('Expected an empty argument object.')
      }
      return structuredClone(summary)
    },
  })
}

const reviewStatus = { type: 'string', enum: ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT'] }
const closed = properties => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
})
const nullable = type => ({ oneOf: [{ type }, { type: 'null' }] })
const objectRows = { type: 'array', items: { type: 'object' } }

function gapSchema(contract, policy, domains) {
  return {
    contract: { type: 'string', const: contract },
    policy: { type: 'string', const: policy },
    domains: {
      type: 'object',
      properties: Object.fromEntries(domains.map(domain => [domain, reviewStatus])),
      required: domains,
      additionalProperties: false,
    },
    gaps: objectRows,
  }
}

// The registry does not validate raw ToolDefinition arguments. Each demo
// accepts only its own built-in scenario names, including programmatic calls.
function registerDemo(ctx, name, description, choices, run, extra) {
  ctx.tools.register({
    name, description,
    parameters: {
      type: 'object',
      properties: {
        scenario: { type: 'string', enum: [...choices] },
      },
      required: ['scenario'],
      additionalProperties: false,
    },
    output: {
      schema: closed({
        scenario: { type: 'string', enum: [...choices] },
        status: reviewStatus, digest: { type: 'string' }, findings: objectRows,
        authorized: { type: 'boolean', const: false },
        synthetic: { type: 'boolean', const: true },
        ...extra,
      }),
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value) }]
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const selected = parseRouteArgs(args, { scenario: choices }, 'scenario')
      if (!selected) throw new TypeError('Expected only a built-in demo scenario.')
      return run(selected.scenario)
    },
  })
}

const routeChoices = { targetId: targetIds, mode: routeModes, site: routeSites }

function enumProperties(choices) {
  return Object.fromEntries(Object.entries(choices).map(([key, values]) =>
    [key, { type: 'string', enum: [...values] }]))
}

function plainArgs(args) {
  return args && typeof args === 'object' && !types.isProxy(args) && !Array.isArray(args) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(args))
}

function parseRouteArgs(args, choices = routeChoices, required = 'targetId') {
  if (!plainArgs(args)) return
  const inputs = {}
  for (const key of Reflect.ownKeys(args)) {
    const field = Object.getOwnPropertyDescriptor(args, key)
    if (!field?.enumerable || !Object.hasOwn(field, 'value') ||
        !Object.hasOwn(choices, key) || !choices[key].includes(field.value)) return
    inputs[key] = field.value
  }
  if (Object.hasOwn(inputs, required)) return inputs
}

// Keep the full report in the core. Give the model only an evidence index
// alongside the route comparisons and all unresolved gaps.
function routeSummary(report) {
  const routes = report.routes.map(({ findings, evidence, ...route }) => ({
    ...route,
    evidence: evidence.map(({ id, title, ref }) => ({ id, title, ref })),
  }))
  return { ...report, routes }
}

function registerRoutes(ctx) {
  const properties = enumProperties(routeChoices)
  const string = { type: 'string' }
  const object = { type: 'object' }
  const synthetic = { type: 'boolean', const: true }
  const authorized = { type: 'boolean', const: false }
  ctx.tools.register({
    name: 'tsi_chem_compare_routes',
    description: 'Compare built-in synthetic route candidates by target, preference and site. Read-only ranking, never an operational approval.',
    parameters: { type: 'object', properties, required: ['targetId'], additionalProperties: false },
    output: {
      schema: closed({
        contract: { type: 'string', const: 'tsi.routes/1' }, targetId: properties.targetId,
        synthetic, authorized, target: object, weights: object, digest: string,
        options: closed({ mode: properties.mode, site: properties.site }),
        routes: { type: 'array', items: closed({
          id: string, name: string, status: reviewStatus, synthetic, authorized, digest: string,
          metrics: object, score: nullable('number'), domains: object, provenance: object,
          precursors: objectRows, gaps: objectRows,
          evidence: { type: 'array', items: closed({ id: string, title: string, ref: string }) },
        }) },
        ranking: { type: 'array', items: string },
      }),
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value) }]
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const selected = parseRouteArgs(args)
      if (!selected) throw new TypeError('Expected a built-in targetId and optional mode and site.')
      const { targetId, ...options } = selected
      return routeSummary(compareRoutes(targetId, options))
    },
  })
}

function registerPlans(ctx) {
  const choices = { targetId: targetIds, supply: planSupplies }
  const properties = enumProperties(choices)
  let index
  try {
    index = loadPrecedents(process.env.TSI_ORD_INDEX)
  } catch {
    console.warn('TSI ORD index unavailable or unverified. Step matching disabled.')
    index = loadPrecedents()
  }
  ctx.tools.register({
    name: 'tsi_chem_plan_routes',
    description: 'Review fixed multi-step structure hypotheses, shared inputs and step-level references. No experimental validation or authorization. ORD matching depends on a verified host index.',
    parameters: { type: 'object', properties, required: ['targetId'], additionalProperties: false },
    output: {
      schema: closed({
        contract: { type: 'string', const: 'tsi.plan-review/1' }, targetId: properties.targetId,
        synthetic: { type: 'boolean', const: true }, authorized: { type: 'boolean', const: false },
        target: { type: 'string' }, acid: { type: 'string' }, options: closed({ supply: properties.supply }),
        planDigest: { type: 'string' }, digest: { type: 'string' }, ord: { type: 'object' },
        molecules: objectRows, shared: objectRows, routes: objectRows, references: objectRows,
      }),
      render(_args, value) { return [{ type: 'text', text: JSON.stringify(value) }] },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const selected = parseRouteArgs(args, choices)
      if (!selected) throw new TypeError('Expected a built-in targetId and optional supply.')
      const { targetId, ...options } = selected
      return reviewPlan(targetId, options, index)
    },
  })
}

// The digests identify the complete reports, including records omitted here.
const gapLimit = 8
function engineeringSummary({ contract, targetId, synthetic, authorized, options, planDigest, digest, eligible, routes }) {
  return {
    contract, targetId, synthetic, authorized, options, planDigest, digest, eligible,
    routes: routes.map(({ id, name, status, domains, steps, gaps, digest }) => {
      const visible = gaps.length <= gapLimit ? gaps : gaps.toSorted((a, b) =>
        Number(b.status === 'BLOCK') - Number(a.status === 'BLOCK')).slice(0, gapLimit)
      return {
        id, name, status, domains, digest,
        steps: steps.map(({ id, name, local, chain, dependsOn }) => ({ id, name, local, chain, dependsOn })),
        gaps: visible.map(({ id, domain, step, status, reason, owner, action, refs }) =>
          ({ id, domain, step, status, reason, owner, action, refs })),
        remainingGaps: gaps.length - visible.length,
      }
    }),
  }
}

function registerEngineering(ctx) {
  const choices = { targetId: targetIds, supply: planSupplies, change: engineeringChanges, site: routeSites }
  const properties = enumProperties(choices)
  const { targetId, ...options } = properties
  const string = { type: 'string' }
  const ids = { type: 'array', items: string }
  const domains = ['supply', 'handoff', 'equipment', 'compliance', 'lineage']
  const route = closed({
    id: string, name: string, status: reviewStatus, digest: string,
    domains: closed(Object.fromEntries(domains.map(domain => [domain, reviewStatus]))),
    steps: { type: 'array', items: closed({
      id: string, name: string, local: reviewStatus, chain: reviewStatus, dependsOn: ids,
    }) },
    gaps: { type: 'array', items: closed({
      id: string, domain: { type: 'string', enum: domains },
      step: nullable('string'),
      status: { type: 'string', enum: ['BLOCK', 'UNKNOWN', 'CONDITIONAL'] },
      reason: string, owner: string, action: string, refs: ids,
    }) },
    remainingGaps: { type: 'integer' },
  })
  ctx.tools.register({
    name: 'tsi_chem_review_engineering',
    description: 'Review synthetic route dependencies, supply changes, lab-to-pilot handoff, equipment fit and compliance. ' +
      `Up to ${gapLimit} gaps per route, BLOCK first if truncated. Read-only, no operational approval.`,
    parameters: { type: 'object', properties, required: ['targetId'], additionalProperties: false },
    output: {
      schema: closed({
        contract: { type: 'string', const: 'tsi.engineering/1' }, targetId,
        synthetic: { type: 'boolean', const: true }, authorized: { type: 'boolean', const: false },
        options: closed(options), planDigest: string, digest: string, eligible: ids,
        routes: { type: 'array', items: route },
      }),
      render(_args, value) { return [{ type: 'text', text: JSON.stringify(value) }] },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const selected = parseRouteArgs(args, choices)
      if (!selected) throw new TypeError('Expected a built-in targetId and optional supply, change and site.')
      const { targetId, ...options } = selected
      return engineeringSummary(reviewEngineering(targetId, options))
    },
  })
}

// Only a fixed, synthetic case identifier can cross the model boundary.
// Local evaluation cohorts, predictions and human votes stay out of DSH.
function registerDossier(ctx) {
  const choices = { caseId: verificationIds }
  const properties = enumProperties(choices)
  const fields = {
    contract: { type: 'string', const: 'tsi.verification/1' }, ...properties,
    synthetic: { type: 'boolean', const: true }, authorized: { type: 'boolean', const: false },
    status: reviewStatus, digest: { type: 'string' },
    gaps: { type: 'array', items: { type: 'object' } },
  }
  ctx.tools.register({
    name: 'tsi_chem_verify_dossier',
    description: 'Check one fixed fictional V01–V16 dossier for batch balance, impurity transfer, equipment, supply and compliance gaps. No authorization.',
    parameters: { type: 'object', properties, required: ['caseId'], additionalProperties: false },
    output: {
      schema: { type: 'object', properties: fields, required: Object.keys(fields), additionalProperties: false },
      render(_args, value) { return [{ type: 'text', text: JSON.stringify(value) }] },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const selected = parseRouteArgs(args, choices, 'caseId')
      if (!selected) throw new TypeError('Expected a built-in caseId')
      const { contract, caseId, synthetic, authorized, status, digest, gaps } = verificationDemo(selected.caseId)
      return { contract, caseId, synthetic, authorized, status, digest, gaps }
    },
  })
}

// Keep the field index and all outstanding findings, excluding source values,
// scope attestations and any facility for opening user-supplied dossiers.
function revisionSummary(from, to) {
  const { contract, dossierId, synthetic, authorized, before, after, changes, findings, unresolved,
    directSteps, downstreamSteps, affectedSteps, globalChanged } = compareDemoRevisions(from, to)
  const overview = ({ digest, status, domains }) => ({ digest, status, domains })
  return {
    contract, dossierId, synthetic, authorized, from, to,
    before: overview(before), after: overview(after),
    changes: changes.map(({ table, ref, kind, fields }) => ({
      table, ref, kind, fields: fields.map(field => field.key),
    })),
    directSteps, downstreamSteps, affectedSteps, globalChanged,
    resolved: findings.filter(f => f.before && f.before.status !== 'PASS' && f.after?.status === 'PASS')
      .map(f => f.id),
    unresolved,
  }
}

function registerRevisions(ctx) {
  const choices = { from: revisionIds, to: revisionIds }
  const properties = enumProperties(choices)
  const string = { type: 'string' }
  const ids = { type: 'array', items: string }
  const domains = ['balance', 'impurity', 'equipment', 'supply', 'compliance']
  const overview = closed({
    digest: string, status: reviewStatus,
    domains: closed(Object.fromEntries(domains.map(domain => [domain, reviewStatus]))),
  })
  ctx.tools.register({
    name: 'tsi_chem_compare_revisions',
    description: 'Compare two different built-in fictional revisions R1–R5 in order. Summarizes changed fields, affected steps and review gaps. Read-only, no paths, local files or authorization.',
    parameters: closed(properties),
    output: {
      schema: closed({
        contract: { type: 'string', const: 'tsi.revision-diff/1' }, dossierId: string,
        synthetic: { type: 'boolean', const: true }, authorized: { type: 'boolean', const: false },
        ...properties, before: overview, after: overview,
        changes: { type: 'array', items: closed({
          table: string, ref: string, kind: { type: 'string', enum: ['added', 'removed', 'changed'] }, fields: ids,
        }) },
        directSteps: ids, downstreamSteps: ids, affectedSteps: ids, globalChanged: { type: 'boolean' },
        resolved: ids,
        unresolved: { type: 'array', items: closed({
          id: string, domain: { type: 'string', enum: domains },
          step: nullable('string'),
          status: { type: 'string', enum: ['BLOCK', 'UNKNOWN', 'CONDITIONAL'] },
          reason: string, refs: ids,
        }) },
      }),
      render(_args, value) { return [{ type: 'text', text: JSON.stringify(value) }] },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const selected = parseRouteArgs(args, choices, 'from')
      if (!selected || !Object.hasOwn(selected, 'to') || selected.from === selected.to) {
        throw new TypeError('Expected two different built-in revision IDs.')
      }
      return revisionSummary(selected.from, selected.to)
    },
  })
}

// Expose the state of a fixed change review only. No revision input, vote,
// reviewer identity or write operation is available through this tool.
function registerChange(ctx) {
  const choices = { scenario: changeScenarios }
  const properties = enumProperties(choices)
  const integer = { type: 'integer' }
  ctx.tools.register({
    name: 'tsi_chem_review_change',
    description: 'Inspect a fictional change review for supplier replacement, supplementary evidence, dispute, closure, overdraw or line transfer. Read-only, no votes, closure actions or operational authorization.',
    parameters: closed(properties),
    output: {
      schema: closed({
        contract: { type: 'string', const: 'tsi.change-summary/1' }, ...properties,
        synthetic: { type: 'boolean', const: true }, authorized: { type: 'boolean', const: false },
        stage: { type: 'string', enum: ['REVIEW', 'REWORK', 'DISPUTE', 'READY', 'CLOSED'] },
        from: integer, to: integer,
        pendingRoles: { type: 'array', items: { type: 'string', enum: [...reviewRoles] } },
        retained: integer, recheck: integer,
        unresolved: { type: 'array', items: { type: 'string' } },
        independent: { type: 'string', enum: ['PENDING', 'DISPUTED', 'ALIGNED', 'ADJUDICATED'] },
        canClose: { type: 'boolean' },
      }),
      render(_args, value) { return [{ type: 'text', text: JSON.stringify(value) }] },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const selected = parseRouteArgs(args, choices, 'scenario')
      if (!selected) throw new TypeError('Expected a built-in change scenario.')
      return changeSummary(selected.scenario)
    },
  })
}

// The host receives a grounded brief. It cannot invoke a nested model,
// upload a dossier, choose a URL, supply a prompt or register a decision.
function registerAssist(ctx) {
  const choices = { caseId: [...challengeIds(), ...trialIds()] }
  const properties = enumProperties(choices)
  const string = { type: 'string' }
  const ids = { type: 'array', items: string }
  const integer = { type: 'integer' }
  ctx.tools.register({
    name: 'tsi_chem_assist_change',
    description: 'Explain a public synthetic change using local evidence, gaps and review tasks. K001–018 supplier, K019–036 equipment, K037–054 line, K055–072 combined, T001–054 multi-site trials. No model call, private data or approval.',
    parameters: closed(properties),
    output: {
      schema: closed({
        contract: { type: 'string', const: 'tsi.assist/1' }, ...properties,
        synthetic: { type: 'boolean', const: true }, authorized: { type: 'boolean', const: false },
        mode: { type: 'string', const: 'local' }, source: { type: 'string', const: 'local' },
        failure: string, status: reviewStatus, stage: string, summary: string, impact: string,
        retained: integer, recheck: integer, basisDigest: string, digest: string,
        gaps: { type: 'array', items: closed({
          id: string, domain: string, step: nullable('string'),
          status: string, reason: string, refs: ids, explanation: string,
        }) },
        actions: { type: 'array', items: closed({
          role: { type: 'string', enum: [...reviewRoles] }, tasks: ids, checks: ids, refs: ids, action: string,
        }) },
      }),
      render(_args, value) { return [{ type: 'text', text: JSON.stringify(value) }] },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const input = parseRouteArgs(args, choices, 'caseId')
      if (!input) throw new TypeError('Expected one public change case.')
      return assistChange(input.caseId)
    },
  })
}

// Keep the local project store outside the host. A version selects exactly
// one public summary shared by the CLI and workbench.
function registerProject(ctx) {
  const choices = { version: [1, 2, 3] }
  const version = { type: 'integer', enum: [...choices.version] }
  const string = { type: 'string' }
  const strings = { type: 'array', items: string }
  const integer = { type: 'integer' }
  const projectId = { type: 'string', const: 'PJ1' }
  const blank = { type: 'null' }
  const rows = fields => ({ type: 'array', items: closed(fields) })
  ctx.tools.register({
    name: 'tsi_chem_project_snapshot',
    description: 'Read one public fictional project PJ1 snapshot. Version 1 is the baseline, 2 changes line and withdraws a source, 3 adds evidence. No access to local projects or authorization.',
    parameters: closed({ version }),
    output: {
      schema: closed({
        contract: { type: 'string', const: 'tsi.project-summary/1' }, projectId, version,
        hash: string, parent: nullable('string'),
        digest: string, recordedAt: string, engine: string, policy: string,
        synthetic: { type: 'boolean', const: true }, authorized: { type: 'boolean', const: false },
        humanEvaluation: blank, simulatedReview: blank,
        project: closed({ id: projectId, name: string, owner: string, product: string, purpose: string, state: string }),
        request: closed({
          id: string, stage: string, operator: string, contractor: nullable('string'),
          asOf: string, spec: string, scale: closed({ amount: string, unit: string }),
          route: string, routeVersion: integer, process: string, processVersion: integer,
          site: string, line: string, start: string, end: string,
          dossier: closed({ id: string, version: integer, hash: string }),
        }),
        activities: rows({
          id: string, phase: string, on: string, step: nullable('string'),
          batch: nullable('string'), outcome: string, note: string, sources: strings,
        }),
        sources: rows({
          id: string, version: integer, kind: string, locator: string, digest: string, uses: strings,
          from: string, until: string, withdrawnOn: nullable('string'),
        }),
        dossierStatus: reviewStatus, changes: strings,
        gaps: rows({ activity: string, source: string, reason: string }),
      }),
      render(_args, value) { return [{ type: 'text', text: JSON.stringify(value) }] },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const selected = parseRouteArgs(args, choices, 'version')
      if (!selected) throw new TypeError('Expected a public project version.')
      return projectDemo().snapshots[selected.version - 1]
    },
  })
}

// The only selectable inputs are published fictional examples. The host
// receives a brief, never sample tables, raw sources or a project path.
function registerLab(ctx) {
  const choices = { caseId: labCaseIds }
  const string = { type: 'string' }
  const strings = { type: 'array', items: string }
  const integer = { type: 'integer' }
  const blank = { type: 'null' }
  const decimal = { oneOf: [string, blank] }
  ctx.tools.register({
    name: 'tsi_chem_lab_handoff',
    description: 'Compare independent lab batches from a public fictional route. LAB1 has exclusions, LAB2 has matched analyses and LAB3 has insufficient comparable batches. Read-only R&D handoff, never pilot approval.',
    parameters: closed(enumProperties(choices)),
    output: {
      schema: closed({
        contract: { type: 'string', const: 'tsi.lab-brief/1' }, ...enumProperties(choices),
        synthetic: { type: 'boolean', const: true }, authorized: { type: 'boolean', const: false },
        humanEvaluation: blank, simulatedReview: blank,
        projectId: string, requestId: string, route: string, routeVersion: integer, digest: string,
        target: closed({
          step: string, metric: string, method: string, methodVersion: integer, basis: string, unit: string,
        }),
        comparison: closed({
          status: { type: 'string', enum: ['COMPARABLE', 'INSUFFICIENT'] },
          count: integer, min: decimal, max: decimal, mean: decimal,
        }),
        batches: { type: 'array', items: closed({
          id: string, outcome: { type: 'string', enum: ['observed', 'failed', 'inconclusive'] },
          value: decimal, reasons: strings, sources: strings,
        }) },
        handoff: closed({
          status: { type: 'string', enum: ['GAPS', 'COMPILED'] },
          outputStep: string, material: string, pending: strings,
        }),
      }),
      render(_args, value) { return [{ type: 'text', text: JSON.stringify(value) }] },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const selected = parseRouteArgs(args, choices, 'caseId')
      if (!selected) throw new TypeError('Expected one public lab case.')
      return labBrief(selected.caseId)
    },
  })
}

const pilotDomains = ['handoff', 'equipment', 'schedule', 'quality', 'compliance', 'supply']

// Both views select a published example. The host cannot supply project
// journals, version pairs, original measurements or review decisions.
function registerPilotBrief(ctx, { name, description, kind, caseIds, brief, fields }) {
  const choices = { caseId: caseIds }
  ctx.tools.register({
    name, description,
    parameters: closed(enumProperties(choices)),
    output: {
      schema: closed({
        contract: { type: 'string', const: `tsi.${kind}-brief/1` }, ...enumProperties(choices),
        synthetic: { type: 'boolean', const: true }, authorized: { type: 'boolean', const: false },
        humanEvaluation: { type: 'null' }, simulatedReview: { type: 'null' },
        projectId: { type: 'string' }, digest: { type: 'string' }, ...fields,
      }),
      render(_args, value) { return [{ type: 'text', text: JSON.stringify(value) }] },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const selected = parseRouteArgs(args, choices, 'caseId')
      if (!selected) throw new TypeError(`Expected one public ${kind} case.`)
      return brief(selected.caseId)
    },
  })
}

function registerPilot(ctx) {
  const string = { type: 'string' }
  const integer = { type: 'integer' }
  registerPilotBrief(ctx, {
    name: 'tsi_chem_pilot_review',
    description: 'Review a fictional pilot request across lab handoff, equipment, schedule, quality, compliance and supply. PIL1 is reviewable, PIL2 lacks evidence, PIL3 has conflicts. Public examples only, no operational approval.',
    kind: 'pilot', caseIds: pilotCaseIds, brief: pilotBrief,
    fields: {
      requestId: string, site: string, line: string, labVersion: integer, dossierVersion: integer, status: reviewStatus,
      domains: closed(Object.fromEntries(pilotDomains.map(key => [key, reviewStatus]))),
      unresolved: { type: 'array', items: closed({
        id: string, domain: { type: 'string', enum: [...pilotDomains] },
        status: { type: 'string', enum: ['BLOCK', 'UNKNOWN', 'CONDITIONAL'] },
        reason: string, refs: { type: 'array', items: string },
      }) },
    },
  })
}

function registerImpact(ctx) {
  const strings = { type: 'array', items: { type: 'string' } }
  const integer = { type: 'integer' }
  const finding = { oneOf: [
    { type: 'string', enum: ['PASS', 'BLOCK', 'UNKNOWN', 'CONDITIONAL'] }, { type: 'null' },
  ] }
  registerPilotBrief(ctx, {
    name: 'tsi_chem_pilot_impact',
    description: 'Compare two public fictional pilot revisions. IMP1 changes line, IMP2 changes site, IMP3 resolves conflicts, IMP4 changes supplier and IMP5 adds evidence. Trace affected steps and gaps. Read-only, no approval.',
    kind: 'impact', caseIds: impactCaseIds, brief: impactBrief,
    fields: {
      from: integer, to: integer, beforeStatus: reviewStatus, afterStatus: reviewStatus,
      directSteps: strings, downstreamSteps: strings,
      gaps: closed({ opened: integer, persistent: integer, resolved: integer, removed: integer, clear: integer }),
      evidence: closed({ inherited: integer, refreshed: integer, invalidated: integer, recheck: integer }),
      issues: { type: 'array', items: closed({
        id: { type: 'string' }, domain: { type: 'string', enum: [...pilotDomains] },
        gap: { type: 'string', enum: ['opened', 'persistent', 'resolved', 'removed'] },
        beforeStatus: finding, afterStatus: finding, refs: strings,
      }) },
    },
  })
}

export function apply(ctx) {
  registerDemo(ctx, 'tsi_chem_review_demo',
    'Review one built-in synthetic chemistry dossier. Read-only demo, never an operational approval. No user data or paths accepted.',
    scenarios, createHarness().demo, {
      contract: { type: 'string', const: 'tsi.review/1' }, policy: { type: 'string', const: 'pilot-dossier/1' },
      requestId: { type: 'string' }, source: closed({ id: { type: 'string' }, version: { type: 'string' } }),
      stages: closed({ design: reviewStatus, plan: reviewStatus, results: reviewStatus }),
    })
  registerDemo(ctx, 'tsi_chem_review_scaleup',
    'Review a synthetic multi-step lab-to-pilot handoff, equipment fit and compliance evidence. Read-only gap report, never an approval.',
    scaleupScenarios, scaleupDemo, {
      ...gapSchema('tsi.scaleup/1', 'synthetic-pilot/1', ['handoff', 'equipment', 'compliance']),
      requestId: { type: 'string' }, lab: { type: 'object' }, target: { type: 'object' }, route: objectRows,
    })
  registerDemo(ctx, 'tsi_chem_review_lineage',
    'Review synthetic batch lineage, resource scheduling and pilot evidence. Read-only gap report, never an approval.',
    lineageScenarios, lineageDemo, {
      ...gapSchema('tsi.lineage/1', 'synthetic-lineage/1', ['lineage', 'schedule', 'pilot']),
      anchor: { type: 'string' }, trace: objectRows, pilot: { type: 'object' },
    })
  registerRoutes(ctx)
  registerPlans(ctx)
  registerEngineering(ctx)
  registerDossier(ctx)
  registerRevisions(ctx)
  registerChange(ctx)
  registerAssist(ctx)
  registerEvidence(ctx)
  registerProject(ctx)
  registerLab(ctx)
  registerPilot(ctx)
  registerImpact(ctx)
  registerSummary(ctx, process.env.TSI_ORD_SUMMARY)
}
