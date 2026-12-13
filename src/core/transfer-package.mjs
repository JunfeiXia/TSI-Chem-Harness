// SPDX-License-Identifier: Apache-2.0
import { types } from 'node:util'
import { reviewDossier } from '../intake.mjs'
import { compileLab } from './lab-review.mjs'
import { pilotImpact } from './pilot-impact.mjs'
import { positive, requireValue } from './project-fields.mjs'
import { projectRange, replayProjectPrefix } from './projects.mjs'
import { journal } from './revisions.mjs'
import { fingerprint } from './transfer.mjs'

const flags = { synthetic: true, authorized: false, humanEvaluation: null, simulatedReview: null }
const maxBytes = 32 * 1024 * 1024
const { encode, validHash, validId } = journal
const sizeCheck = text => requireValue(Buffer.byteLength(text) <= maxBytes, '交接包超出大小限制')

// The original project can refer to non-contiguous dossier versions. Only
// check links whose two ends are actually present. No external files are read.
function checkDossiers(records) {
  const known = new Map()
  for (const { revision: r } of records) {
    if (!r) continue
    const key = r.dossierId + '/' + r.version
    const previous = known.get(key)
    if (previous) requireValue(previous.hash === r.hash, '同一档案版本的摘要冲突')
    else {
      const report = reviewDossier({ contract: 'tsi.intake/1', tables: r.report.tables })
      const body = { contract: 'tsi.revision/1', version: r.version, parent: r.parent, digest: report.digest,
        dossierId: r.dossierId, synthetic: true, authorized: false, engine: r.engine, recordedAt: r.recordedAt,
        status: report.status, report }
      requireValue(fingerprint(body) === r.hash, '档案无法按当前规则回放')
      known.set(key, r)
    }
  }
  for (const r of known.values()) {
    const prior = known.get(r.dossierId + '/' + (r.version - 1))
    requireValue(!prior || prior.hash === r.parent, '工程档案父版不一致')
  }
}

function manifestEntry(s) {
  const { request, sources, pilot } = s.input
  const proofs = pilot ? [pilot.quality, pilot.plan, ...pilot.compliance].filter(Boolean) : []
  return { version: s.version, hash: s.hash, parent: s.parent, engine: s.engine, policy: s.policy,
    requestId: request?.id ?? null, labDigest: s.labDigest ?? null, dossier: request?.dossier ?? null,
    reviewDigest: s.pilotReview?.digest ?? null,
    sources: sources.map(row => ({ id: row.id, version: row.version, digest: fingerprint(row) })),
    proofs: proofs.map(row => ({ ref: row.ref, digest: fingerprint(row) })) }
}

function transition(left, right) {
  const impact = pilotImpact(left, right)
  const issues = impact.checks.filter(c => c.gap !== 'clear').map(c => ({ id: c.id, gap: c.gap }))
  return { from: left.version, to: right.version, beforeStatus: impact.before.status,
    afterStatus: impact.after.status, comparable: impact.comparable, gaps: impact.gaps, issues, digest: impact.digest }
}

function assemble(history, from, to) {
  const first = history[from - 1], last = history[to - 1]
  const impact = pilotImpact(first, last)
  checkDossiers(history)
  const pilots = history.slice(from - 1).filter(s => s.pilotReview)
  const labs = new Set(pilots.map(p => p.input.pilot.lab.version))
  const handoffs = [...labs].sort((a, b) => a - b).map(version => {
    const lab = history[version - 1]
    const report = compileLab(lab.input, lab.gaps, lab.engine)
    requireValue(report.digest === lab.labDigest, '交接包小试摘要不一致')
    return { ...report, snapshot: { version, hash: lab.hash } }
  })
  const timeline = pilots.slice(1).map((s, i) => transition(pilots[i], s))
  const body = { contract: 'tsi.transfer-package/1', policy: 'synthetic-transfer-package/1',
    ...flags, projectId: first.projectId, from, to, manifest: history.map(manifestEntry),
    impact, timeline, handoffs, history }
  const result = { ...body, digest: fingerprint(body) }
  sizeCheck(encode(result))
  return result
}

export function buildTransferPackage(root, id, from, to) {
  const { records } = projectRange(root, id, from, to, true)
  return assemble(records, from, to)
}

// Examine data descriptors before serializing API inputs. In particular,
// never invoke a supplied getter, Proxy trap or toJSON method.
function plainData(value, depth = 0) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)) return
  if (typeof value !== 'object' || types.isProxy(value) || depth > 32) throw new Error()
  const array = Array.isArray(value)
  if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) throw new Error()
  const keys = Reflect.ownKeys(value)
  if (array && keys.length !== value.length + 1) throw new Error()
  for (const [i, key] of keys.entries()) {
    if (array && key === 'length') continue
    const d = Object.getOwnPropertyDescriptor(value, key)
    if (typeof key !== 'string' || !d.enumerable || !('value' in d) || (array && key !== String(i))) throw new Error()
    plainData(d.value, depth + 1)
  }
}

export function verifyTransferPackage(bundle, expectedDigest) {
  try {
    plainData(bundle)
    const encoded = encode(bundle)
    sizeCheck(encoded)
    const { projectId, from, to, history, digest, ...rest } = bundle
    if (rest.contract !== 'tsi.transfer-package/1' || !validId(projectId) || !positive(from) ||
        !positive(to) || from >= to || !Array.isArray(history) || history.length !== to ||
        !validHash(digest) || (expectedDigest !== undefined && digest !== expectedDigest)) throw new Error()
    const rebuilt = assemble(replayProjectPrefix(projectId, history), from, to)
    if (encode(rebuilt) !== encoded) throw new Error()
    return { contract: 'tsi.transfer-verification/1', ...flags, verified: true, pinned: expectedDigest !== undefined,
      projectId, from, to, digest, impactDigest: rebuilt.impact.digest, versions: history.length,
      status: rebuilt.impact.after.status }
  } catch {
    throw new Error('交接包结构、内容、版本链或预期摘要校验失败')
  }
}

// Require the canonical compact JSON emitted by the CLI. Duplicate names,
// rounding of numeric tokens and extra fields must not survive parsing.
export function verifyTransferFile(path, expectedDigest) {
  const raw = journal.readFile(path)
  const parsed = JSON.parse(raw)
  if (encode(parsed) !== raw) throw new Error('请使用原始交接包文件')
  return verifyTransferPackage(parsed, expectedDigest)
}
