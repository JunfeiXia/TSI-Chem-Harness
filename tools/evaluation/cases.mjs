// SPDX-License-Identifier: Apache-2.0
// Reference judgments are specified independently of the code that scores
// the rules. All evidence and split dates in this exercise are fictional.
import { lineageFixture } from '../../src/providers/lineage.mjs'
import { subjectDigest } from '../../src/core/ledger.mjs'

function development() {
  const { pilot, sources, events, plan } = lineageFixture()
  return { target: pilot.target, anchor: 'P-03', sources, events, plan }
}

// A second network: one feed, two parallel treatments, a final combination.
// No external co-feed. Its process record, disposition and timing are distinct.
function holdout() {
  const target = { site: 'SITE-K', process: 'PROCESS-07', configuration: 'K-03',
    path: 'LINK-05', schedule: 'W7', start: '2026-11-21', end: '2026-11-23' }
  const approved = ref => ({
    ref, state: 'verified', reviewer: 'REVIEW-K', withdrawn: false, scope: { ...target }
  })
  const flow = (lot, amount) => ({ lot, amount, unit: 'mg' })
  const lot = (name, amount, disposition = 'intermediate') => ({
    ...flow(name, amount), disposition, material: 'DEMO-Y', phase: 'liquid',
    method: 'M-7', basis: 'received'
  })
  const sources = [{ ...lot('K0', 8000), review: { ...approved('FEED/07'), lot: 'K0' } }]
  const step = (id, kind, inputs, outputs) => ({ id, kind, inputs, outputs,
    review: { ...approved('DOC/' + id), event: id, kind } })
  const events = [
    step('K1', 'split', [flow('K0', 8000)], [lot('X', 3000), lot('Y', 5000)]),
    step('K2', 'recover', [flow('X', 3000)], [lot('T', 2800), lot('U', 200, 'residue')]),
    step('K3', 'rework', [flow('Y', 5000)], [lot('V', 5000)]),
    step('K4', 'merge', [flow('T', 2800), flow('V', 5000)], [lot('Z', 7800, 'product')])
  ]
  const plan = { ...approved('TIMING/07'), slots: 6, capacity: 12, unit: 'slot',
    reservations: [{ ref: 'OTHER/07', start: 3, end: 4, load: 3 }],
    tasks: [
      { event: 'K1', asset: 'A7', start: 1, end: 1, load: 4 },
      { event: 'K2', asset: 'A8', start: 2, end: 3, load: 3 },
      { event: 'K3', asset: 'A9', start: 3, end: 5, load: 5 },
      { event: 'K4', asset: 'A7', start: 6, end: 6, load: 3 }
    ] }
  return { target, anchor: 'K0', sources, events, plan }
}

const ready = 'REVIEWABLE'
const unknown = 'NEEDS_REVIEW'
const conflict = 'CONFLICT'

export function referenceCases() {
  const cases = []
  function add(factory, reference, edit = () => {}) {
    const input = factory()
    edit(input)
    for (const item of [...input.sources, ...input.events]) item.review.digest = subjectDigest(item)
    const first = factory === development
    cases.push({ id: 'case-' + (cases.length + 1),
      source: first ? 'fictional-exercise-a' : 'fictional-exercise-b',
      family: first ? 'X' : 'Y', date: first ? '2026-09-18' : '2026-11-20',
      input, expected: reference, critical: reference === conflict })
  }

  add(development, ready)
  add(development, ready, b => { b.plan.tasks[4].start = 7 })
  add(development, ready, b => { b.plan.capacity = 9 })
  add(development, ready, b => { b.plan.reservations = [] })
  add(development, ready, b => { b.events[4].outputs[0].amount = 1050; b.events[4].outputs[0].unit = 'g' })
  add(development, unknown, b => { b.events[2].review.state = 'pending' })
  add(development, unknown, b => { b.plan.tasks.pop() })
  add(development, unknown, b => { b.events[4].inputs[0].lot = 'unlisted' })
  add(development, unknown, b => { b.sources[0].review.withdrawn = true })
  add(development, unknown, b => { b.events[1].outputs[0].method = '' })
  add(development, conflict, b => { b.events[3].outputs[1].amount = 51 })
  add(development, conflict, b => { b.sources[1].material = 'other' })
  add(development, conflict, b => { b.events[2].inputs[0].lot = 'A' })
  add(development, conflict, b => { b.events[3].outputs[0].lot = 'C' })
  add(development, conflict, b => { b.plan.tasks[2].asset = 'U2' })
  add(development, conflict, b => { b.plan.tasks[4].start = 5 })
  add(development, conflict, b => { b.plan.reservations[0].load = 4 })
  add(development, conflict, b => { b.events[3].review.state = 'rejected' })
  add(development, conflict, b => { b.events[2].inputs[0].lot = 'D' })
  add(development, conflict, b => { b.events[4].inputs[1].lot = 'W' })

  add(holdout, ready)
  add(holdout, ready, b => { b.plan.reservations[0].load = 4 })
  add(holdout, ready, b => { b.plan.tasks[2].start = 4 })
  add(holdout, ready, b => { Object.assign(b.sources[0], { amount: 8, unit: 'g' }) })
  add(holdout, ready, b => { b.plan.reservations[0].start = 4 })
  add(holdout, unknown, b => { b.events[1].review.scope.path = 'old' })
  add(holdout, unknown, b => { b.events[1].outputs[0].unit = 'n/a' })
  add(holdout, unknown, b => { b.plan.reservations = null })
  add(holdout, unknown, b => { b.events[1].review.reviewer = '' })
  add(holdout, unknown, b => { b.events[3].inputs[1].lot = 'K-absent' })
  add(holdout, conflict, b => { b.events[3].outputs[0].phase = 'solid' })
  add(holdout, conflict, b => { b.events[1].outputs[1].amount = 250 })
  add(holdout, conflict, b => { b.events[2].inputs[0].lot = 'X' })
  add(holdout, conflict, b => { b.events[3].outputs[0].lot = 'K0' })
  add(holdout, conflict, b => { b.events[1].inputs[0].lot = 'T' })
  add(holdout, conflict, b => { b.plan.capacity = 10 })
  add(holdout, conflict, b => { b.plan.tasks[1].asset = 'A9' })
  add(holdout, conflict, b => { b.plan.tasks[3].start = 5 })
  add(holdout, conflict, b => { b.sources[0].review.state = 'rejected' })
  add(holdout, conflict, b => { b.events[3].inputs[0].lot = 'U' })
  return cases
}
