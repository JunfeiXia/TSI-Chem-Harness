// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs'
import { compareRoutes, routeModes, routeSites } from '../chem.mjs'
import catalog from '../providers/molecules.json' with { type: 'json' }
import { routeFixture } from '../providers/route-evidence.mjs'
import { planRoutes, planSupplies } from '../core/planner.mjs'
import { engineeringChanges, reviewEngineering } from '../engineering.mjs'
import { verificationIds, verificationDemo } from '../verification.mjs'
import { demoInput, revisionIds } from '../dossier.mjs'
import { projectDemo } from '../project.mjs'
import { labCaseIds, labDemo } from '../lab.mjs'
import { pilotCaseIds, pilotDemo } from '../pilot.mjs'
import { impactCaseIds, impactDemo } from '../impact.mjs'
import { pilotReasons } from '../core/pilot-review.mjs'
import { changeDemo, changeScenarios } from '../change.mjs'
import { batchData } from './batch-data.mjs'
import { knowledgeData } from './knowledge-data.mjs'
import performanceSnapshot from '../providers/performance-snapshot.json' with { type: 'json' }
import focusSnapshot from '../providers/focus-snapshot.json' with { type: 'json' }
import strategySnapshot from '../providers/strategy-snapshot.json' with { type: 'json' }
import stressSnapshot from '../providers/stress-snapshot.json' with { type: 'json' }
import { searchCards } from '../core/knowledge.mjs'
import { autoBenchmark } from '../core/auto-benchmark.mjs'
import { reviewDossier } from '../intake.mjs'
import { diffDossiers } from '../core/revisions.mjs'
import { reasons } from './revision-report.mjs'
import intake from '../providers/intake.json' with { type: 'json' }
import { reviewPlan } from '../planning.mjs'
import { loadPrecedents } from '../core/precedents.mjs'
import pkg from '../../package.json' with { type: 'json' }

// An explicit whitelist keeps drill-down limited to the public exercise.
// Review locators point back to the lot or movement being assessed.
function indexRecords({ pilot, sources, events, plan }) {
  const { lab, bridges, steps, equipment, compliance } = pilot
  const rows = [
    ...lab.runs, ...bridges, ...steps.filter(s => s.specRef),
    equipment.route, equipment.shared, ...equipment.shared.bookings,
    ...equipment.assignments.flatMap(a => [a.required, a.capability, a.inspection]),
    ...compliance.applicability, ...compliance.evidence,
    ...sources, ...events, plan, ...plan.reservations
  ]
  return Object.fromEntries(rows.map(row => [row.ref ?? row.specRef ?? row.review.ref, row]))
}

// Chemistry and business rules stay out of the browser. Each scope gets one
// evidence snapshot. Only ranks, scores and report hashes vary by preference.
function snapshot(id, site) {
  const views = routeModes.map(mode => compareRoutes(id, { mode, site }))
  const { contract, synthetic, authorized, targetId, target, routes } = views[0]
  const header = { contract, synthetic, authorized, targetId, target }
  const modes = Object.fromEntries(views.map(v => [v.options.mode, {
    digest: v.digest, options: v.options, weights: v.weights, ranking: v.ranking,
    scores: Object.fromEntries(v.routes.map(r => [r.id, r.score]))
  }]))
  const exercises = Object.fromEntries(routes.map(r => {
    const { bundle } = routeFixture(id, r.id, site)
    const { sources, events, plan, pilot } = bundle
    return [r.id, { sources, events, plan, scope: pilot.target, records: indexRecords(bundle) }]
  }))
  return { header, routes, modes, exercises }
}

// Many scenarios cite identical records. Pool only byte-identical rows and
// keep their order so the browser can export the exact core snapshot.
function engineeringSnapshots() {
  const rows = []
  const seen = new Map()
  function intern(row) {
    const key = JSON.stringify(row)
    if (!seen.has(key)) {
      seen.set(key, rows.length)
      rows.push(row)
    }
    return seen.get(key)
  }
  const views = {}
  for (const { id } of catalog.targets) for (const site of routeSites) {
    for (const supply of planSupplies) for (const change of engineeringChanges) {
      const view = reviewEngineering(id, { site, supply, change })
      for (const r of view.routes) {
        for (const key of ['findings', 'gaps', 'records', 'links', 'assets']) r[key] = r[key].map(intern)
      }
      views[[id, site, supply, change].join('/')] = view
    }
  }
  return { views, rows }
}

function versionSamples() {
  const versions = Object.fromEntries(revisionIds.map(id => [id, reviewDossier(demoInput(id))]))
  const comparisons = {}
  for (const from of revisionIds) for (const to of revisionIds) {
    if (from !== to) comparisons[from + '/' + to] = diffDossiers(versions[from], versions[to])
  }
  const files = Object.fromEntries(['template', 'example'].map(id => [id,
    readFileSync(new URL('../../templates/' + id + '.xlsx', import.meta.url), 'base64')]))
  const requests = Object.fromEntries(changeScenarios.map(key => [key, changeDemo(key)]))
  return { versions, comparisons, files, sheets: intake.sheets, reasons, requests }
}

const text = name => readFileSync(new URL(name, import.meta.url), 'utf8')
let revisions
let engineering
let reports
let batch
let trial
let knowledge
let impacts
export function demoDesk() {
  batch ??= batchData()
  return batch.desk
}
export function buildPage(token = '', index = loadPrecedents(), enableAssist = false) {
  if (!/^[a-zA-Z0-9_-]*$/.test(token)) throw new TypeError('Invalid local token')
  if (!token && index.summary.loaded) throw new TypeError('Offline export excludes external data')
  reports ??= Object.fromEntries(catalog.targets.map(t => [t.id,
    Object.fromEntries(routeSites.map(site => [site, snapshot(t.id, site)]))]))
  const plans = Object.fromEntries(catalog.targets.map(t => [t.id,
    Object.fromEntries(planSupplies.map(supply => [supply, reviewPlan(t.id, { supply }, index)]))]))
  const diagrams = Object.fromEntries(catalog.targets.flatMap(t =>
    planRoutes(t.id).molecules.map(m => [m.id, m.svg])))
  engineering ??= engineeringSnapshots()
  const verification = Object.fromEntries(verificationIds.map(id => [id, verificationDemo(id)]))
  revisions ??= versionSamples()
  batch ??= batchData()
  trial ??= autoBenchmark()
  knowledge ??= knowledgeData()
  impacts ??= Object.fromEntries(impactCaseIds.map(id => [id, impactDemo(id)]))
  const data = JSON.stringify({ version: pkg.version, catalog, reports, plans, diagrams, engineering, trial, knowledge,
    strategySnapshot, stressSnapshot, focusSnapshot, performanceSnapshot,
    verification, revisions, batch, project: projectDemo(), labs: Object.fromEntries(labCaseIds.map(id => [id, labDemo(id)])),
    pilotReasons: { ...reasons, ...pilotReasons },
    pilots: Object.fromEntries(pilotCaseIds.map(id => [id, pilotDemo(id)])),
    impacts,
    liveAssist: Boolean(token && enableAssist) }).replaceAll('<', '\\u003c')
  const page = `<title>TSI Chem · 化学研发工作台</title>
<link rel="icon" href="data:,">
<style>${text('ui.css')}
${text('plan.css')}
${text('engineering.css')}
${text('verification.css')}
${text('versions.css')}
${text('change.css')}
${text('batch.css')}
${text('trial.css')}
${text('benchmark.css')}
${text('knowledge.css')}
${text('project.css')}
${text('lab.css')}
${text('pilot.css')}
${text('impact.css')}</style></head>
<body>
<header id="header"></header>
<main id="main"></main>
<footer id="footer"></footer>
<dialog id="drawer" aria-labelledby="dialog-title"></dialog>
<div id="toast" role="status" hidden></div>
<script type="application/json" id="data">${data}</script>
<script>${text('app.js')}
${text('plan-ui.js')}
${text('engineering-ui.js')}
${text('verification-ui.js')}
${text('versions-ui.js')}
${text('project-ui.js')}
${text('lab-ui.js')}
${text('pilot-ui.js')}
${text('impact-ui.js')}
${text('change-ui.js')}
${text('batch-ui.js')}
${text('benchmark-ui.js')}
const searchKnowledgeCards = ${searchCards.toString()}
${text('knowledge-ui.js')}
openBookmark()
render()</script>
</body></html>`
  const connect = token ? "'self'" : "'none'"
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="tsi-token" content="${token}">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src ${connect}; base-uri 'none'; form-action 'none'">
${page}`
}
