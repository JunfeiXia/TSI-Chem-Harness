// SPDX-License-Identifier: Apache-2.0
import { demoInput } from './dossier.mjs'
import { reviewDossier } from './intake.mjs'
import { fingerprint } from './core/transfer.mjs'
import { beginChange, applyChange, ballotFor, viewChange } from './core/change-control.mjs'
import { reviewRoles } from './core/review-scope.mjs'

export const changeScenarios = Object.freeze(['supplier', 'supplement', 'dispute', 'closed', 'overdraw', 'line'])
export const demoTeam = Object.freeze({ owner: 'O1', research: 'R1', process: 'P1', equipment: 'D1',
  quality: 'Q1', ehs: 'H1', procurement: 'S1', A: 'V11', B: 'V12', C: 'V13' })

// Fixed scripts intentionally disagree on R3. Run them against an in-memory
// fixture for DSH or an isolated, newly-created E1 store for the CLI demo.
export function exerciseChanges({ save, send, sheet, capture }) {
  let report
  let note = 0
  const act = cmd => { report = send(cmd) }
  const mark = key => capture(key, structuredClone(report))
  const open = (id, from, to, reason, requestRef) =>
    act({ type: 'open', id, from, to, reason, requestRef, team: demoTeam })
  const advance = (to, responseRef) =>
    act({ type: 'advance', binding: report.binding, owner: demoTeam.owner, to, responseRef })
  const vote = (seat, status, refs) => {
    const { code } = sheet(seat)
    act({ type: 'vote', answer: { code, reviewer: demoTeam[seat], status, refs } })
  }
  function collect() {
    for (const role of reviewRoles) {
      const items = report.tasks.filter(t => t.role === role && !t.opinion).map(t => {
        const blocked = t.unresolved.includes('balance.allocation.B1')
        const verdict = blocked ? 'REJECT' : t.unresolved.length ? 'REWORK' : 'ACCEPT'
        const reason = blocked ? 'CONTRADICTION' : t.unresolved.length ? 'SCOPE' : 'SUPPORTED'
        return { task: t.id, digest: t.digest, verdict, reason, refs: t.refs, noteRef: 'OP' + ++note }
      })
      if (items.length) act({ type: 'opinion', binding: report.binding, reviewer: demoTeam[role], role, items })
    }
  }
  const r1 = save('R1')
  open('M1', r1, save('R2'), 'SUPPLIER', 'REQ1')
  collect()
  for (const seat of ['A', 'B']) vote(seat, 'NEEDS_REVIEW', ['X2', 'Z2', 'C2', 'C3', 'J1'])
  mark('supplier')
  const r3 = save('R3')
  advance(r3, 'FIX1')
  mark('supplement')
  collect()
  vote('A', 'REVIEWABLE', ['Z4', 'W2', 'W3', 'J2'])
  vote('B', 'NEEDS_REVIEW', ['J1', 'J2'])
  mark('dispute')
  vote('C', 'REVIEWABLE', ['J1', 'J2', 'Z4', 'W2', 'W3'])
  act({ type: 'close', binding: report.binding, owner: demoTeam.owner, recordRef: 'END1' })
  mark('closed')
  open('M2', r3, save('R4'), 'ALLOCATION', 'REQ2')
  collect()
  for (const seat of ['A', 'B']) vote(seat, 'CONFLICT', ['X1', 'N1', 'N3'])
  mark('overdraw')
  advance(save('R5'), 'FIX2')
  mark('line')
}

let snapshots
function build() {
  const saved = new Map()
  const result = {}
  let state, parent = null
  const lookup = key => saved.get(key)
  exerciseChanges({
    save(id) {
      const report = reviewDossier(demoInput(id))
      // Domain-separated identities for public fixtures. Never impersonate
      // a stored revision, a real-time receipt or a private ballot key.
      const hash = fingerprint(['fixture', id, report.digest, parent])
      saved.set(hash, { hash, report, digest: report.digest, version: saved.size + 1,
        parent, dossierId: report.dossierId, synthetic: true })
      parent = hash
      return hash
    },
    send(action) {
      if (action.type === 'open') state = beginChange(action, lookup, fingerprint(['demo', action.id]))
      else applyChange(state, action, lookup)
      return viewChange(state)
    },
    sheet: seat => ballotFor(state, seat),
    capture(key, value) {
      const decisions = Object.entries(state.votes).map(([seat, { status, refs }]) => ({ seat, status, refs }))
      result[key] = { ...value, decisions, scenario: key, mode: 'scripted' }
    }
  })
  return result
}

export function changeDemo(scenario) {
  if (!changeScenarios.includes(scenario)) throw new RangeError('Unknown change scenario')
  snapshots ??= build()
  return structuredClone(snapshots[scenario])
}

export function changeSummary(scenario) {
  const { stage, before, after, pendingRoles, retained, recheck, unresolved, independent, canClose } = changeDemo(scenario)
  return { contract: 'tsi.change-summary/1', scenario, synthetic: true, authorized: false, stage,
    from: before.version, to: after.version, pendingRoles, retained, recheck, unresolved, independent, canClose }
}
