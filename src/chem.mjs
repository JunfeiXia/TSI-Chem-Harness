// SPDX-License-Identifier: Apache-2.0
import catalog from './providers/molecules.json' with { type: 'json' }
import { buildRouteReview } from './core/routes.mjs'

export const targetIds = Object.freeze(catalog.targets.map(t => t.id))
export const routeModes = Object.freeze(['balanced', 'cost', 'cycle', 'waste'])
export const routeSites = Object.freeze(['original', 'transfer'])

export function compareRoutes(targetId, options = {}) {
  if (!targetIds.includes(targetId)) throw new RangeError('Unknown target')
  return buildRouteReview(catalog.targets.find(t => t.id === targetId), options)
}
