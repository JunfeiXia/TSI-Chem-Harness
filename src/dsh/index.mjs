// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import {
  createHarness, lineageDemo, lineageScenarios, scaleupDemo, scaleupScenarios, scenarios,
} from '../index.mjs'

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
      schema: {
        type: 'object',
        properties: {
          contract: { type: 'string', const: 'tsi.ord.summary/1' },
          synthetic: { type: 'boolean', const: false },
          authorized: { type: 'boolean', const: false },
          counts: {
            type: 'object', properties: { rows: { type: 'integer', const: 750 } },
            required: ['rows'], additionalProperties: true,
          },
        },
        required: ['contract', 'synthetic', 'authorized', 'counts'],
        additionalProperties: true,
      },
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value) }]
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      if (!args || typeof args !== 'object' || Array.isArray(args) || Reflect.ownKeys(args).length) {
        throw new TypeError('Expected an empty argument object.')
      }
      return structuredClone(summary)
    },
  })
}

const reviewStatus = { type: 'string', enum: ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT'] }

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
    findings: { type: 'array', items: { type: 'object' } },
    gaps: { type: 'array', items: { type: 'object' } },
  }
}

// The registry does not validate raw ToolDefinition arguments. Each demo
// accepts only its own built-in scenario names, including programmatic calls.
function registerDemo(ctx, name, description, choices, run, extra = {}) {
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
      schema: {
        type: 'object',
        properties: {
          scenario: { type: 'string', enum: [...choices] },
          status: reviewStatus,
          authorized: { type: 'boolean', const: false },
          synthetic: { type: 'boolean', const: true },
          ...extra,
        },
        required: ['scenario', 'status', 'authorized', 'synthetic', ...Object.keys(extra)],
        additionalProperties: true,
      },
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value) }]
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const scenario = args && typeof args === 'object' && !Array.isArray(args) &&
        Reflect.ownKeys(args).length === 1 && Object.getOwnPropertyDescriptor(args, 'scenario')?.value
      if (!choices.includes(scenario)) {
        throw new TypeError('Expected only a built-in demo scenario.')
      }
      return run(scenario)
    },
  })
}

export function apply(ctx) {
  registerDemo(ctx, 'tsi_chem_review_demo',
    'Review one built-in synthetic chemistry dossier. Read-only demo, never an operational approval. No user data or paths accepted.',
    scenarios, createHarness().demo)
  registerDemo(ctx, 'tsi_chem_review_scaleup',
    'Review a synthetic multi-step lab-to-pilot handoff, equipment fit and compliance evidence. Read-only gap report, never an approval.',
    scaleupScenarios, scaleupDemo,
    gapSchema('tsi.scaleup/1', 'synthetic-pilot/1', ['handoff', 'equipment', 'compliance']))
  registerDemo(ctx, 'tsi_chem_review_lineage',
    'Review synthetic batch lineage, resource scheduling and pilot evidence. Read-only gap report, never an approval.',
    lineageScenarios, lineageDemo,
    gapSchema('tsi.lineage/1', 'synthetic-lineage/1', ['lineage', 'schedule', 'pilot']))
  registerSummary(ctx, process.env.TSI_ORD_SUMMARY)
}
