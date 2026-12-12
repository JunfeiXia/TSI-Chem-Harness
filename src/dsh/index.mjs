// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { createHarness, scenarios } from '../index.mjs'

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

// DSH supports raw ToolDefinition objects. Validate here as the registry does
// not validate raw arguments, and keep the model-facing interface closed.
export function apply(ctx) {
  const harness = createHarness()
  ctx.tools.register({
    name: 'tsi_chem_review_demo',
    description: 'Review one built-in synthetic chemistry dossier. Read-only demo, never an operational approval. No user data or paths accepted.',
    parameters: {
      type: 'object',
      properties: {
        scenario: { type: 'string', enum: [...scenarios] },
      },
      required: ['scenario'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          scenario: { type: 'string', enum: [...scenarios] },
          status: { type: 'string', enum: ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT'] },
          authorized: { type: 'boolean', const: false },
          synthetic: { type: 'boolean', const: true },
        },
        required: ['scenario', 'status', 'authorized', 'synthetic'],
        additionalProperties: true,
      },
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value) }]
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      if (!args || typeof args !== 'object' || Array.isArray(args) ||
          !Object.hasOwn(args, 'scenario') || Object.keys(args).length !== 1 ||
          !scenarios.includes(args.scenario)) {
        throw new TypeError('Expected only a built-in demo scenario.')
      }
      return harness.demo(args.scenario)
    },
  })
  registerSummary(ctx, process.env.TSI_ORD_SUMMARY)
}
