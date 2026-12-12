// SPDX-License-Identifier: Apache-2.0
// Arbitrary fixture ranges and scheduling slots only. No real assets.
export function equipmentFixture(target, steps, scenario) {
  const { site, configuration, path, process, scale, envelope, inventory,
    activity, outlet, schedule, start, end } = target
  const location = { site, configuration, path }
  const demandScope = { process, scale, envelope, inventory }
  const conditions = { ...location, ...demandScope }
  const record = (ref, scope) => ({
    ref: 'fixture/equipment/' + ref, scope: { ...scope }, state: 'verified', reviewer: 'DEMO-ENG', withdrawn: false
  })
  const assignments = steps.map(({ id, operation }, i) => {
    const asset = 'DEMO-UNIT-' + (i + 1)
    return {
      step: id, operation, asset,
      required: { ...record('demand/' + id, demandScope), step: id, unit: 'mL', bounds: [2000, 4000] },
      capability: { ...record('fit/' + id, conditions), asset, operation, unit: 'L', bounds: [1, 5] },
      inspection: { ...record('inspection/' + id, location), asset, from: start, until: end }
    }
  })
  const route = { ...record('line', { ...conditions, activity, outlet }),
    assets: assignments.map(row => row.asset) }
  const shared = {
    ...record('shared', { ...conditions, schedule, start, end }),
    unit: 'slot', demand: 4, capacity: 10, complete: true,
    bookings: [
      { ref: 'fixture/booking/a', unit: 'slot', load: 3, from: start, until: start },
      { ref: 'fixture/booking/b', unit: 'slot', load: 3, from: end, until: end }
    ]
  }
  if (scenario === 'equipment-gap') {
    assignments[1].capability.bounds = [1, 3]
    assignments[2].inspection.until = start
    shared.bookings[1].from = start
    shared.bookings[1].load = 4
  }
  return { route, assignments, shared }
}
