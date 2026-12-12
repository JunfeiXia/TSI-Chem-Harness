// SPDX-License-Identifier: Apache-2.0
import { createHarness, scenarios } from '../index.mjs'

export { createHarness }
export const name = 'tsi-chem-harness'
export const inject = ['tools']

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
}
