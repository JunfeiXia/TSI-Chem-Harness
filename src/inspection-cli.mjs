// SPDX-License-Identifier: Apache-2.0
import { randomBytes } from 'node:crypto'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { readCommandFile } from './core/intake-file.mjs'
import { checkProjectDestination, readProject } from './core/projects.mjs'
import { pilotExample } from './pilot.mjs'
import { createInspectionReader, inspectionDigest, inspectionScope, verifyInspectionAudit } from './inspection.mjs'

// A local reference adapter for one preconfigured synthetic certificate.
// The process owner provisions the paths and identity, never the query.
function readJson(path) {
  return readCommandFile(path, (key, value, context) => {
    if (typeof value === 'number' && (!Number.isSafeInteger(value) || String(value) !== context.source)) {
      throw new TypeError()
    }
    return value
  })
}

function summary(root, hash) {
  const { events, ...head } = verifyInspectionAudit(root, hash)
  return { ...head, decisions: events.map(({ event: e }) => e.status) }
}

async function demo(dir) {
  checkProjectDestination(dir)
  mkdirSync(dir, { mode: 0o700 })
  const save = (name, data) => {
    const file = join(dir, name + '.json')
    writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    return file
  }
  const scope = inspectionScope(pilotExample().records[1], 'D1')
  const record = { contract: 'tsi.inspection/1', synthetic: true, scope, version: 1,
    state: 'verified', from: '2026-01-01', until: '2026-12-31' }
  const next = { ...record, version: 2, state: 'withdrawn' }
  const active = { subject: 'U1', scope, policy: 1, state: 'active', from: '2000-01-01T00:00:00.000Z',
    until: '2099-01-01T00:00:00.000Z', version: 1, digest: inspectionDigest(record) }
  const first = save('head', record), second = save('withdrawn', next)
  const grant = save('grant', active)
  const revoked = save('revoked', { ...active, policy: 2, state: 'revoked' })
  const renewed = save('renewed', { ...active, policy: 3, version: 2, digest: inspectionDigest(next) })
  const auditRoot = join(dir, 'audit')
  let policy = grant, source = first
  const read = createInspectionReader({ subject: 'U1', auditKey: randomBytes(32), auditRoot,
    clock: () => new Date('2026-12-16T00:00:00.000Z'),
    resolveGrant: () => readJson(policy), readHead: () => readJson(source) })
  const steps = []
  async function run(target, expected) {
    const result = await read(target)
    if (result.status !== expected) throw new Error()
    steps.push(result)
  }
  await run(scope, 'MATCHED')
  await run({ ...scope, projectId: 'PJ9' }, 'DENIED')
  source = join(dir, 'unavailable.json')
  await run(scope, 'OFFLINE')
  source = second
  await run(scope, 'CONFLICT')
  policy = revoked
  await run(scope, 'REVOKED')
  policy = grant
  await run(scope, 'REVOKED')
  policy = renewed
  await run(scope, 'WITHDRAWN')
  const report = summary(auditRoot, steps.at(-1).audit.hash)
  save('results', { ...report, steps })
  return report
}

function overlaps(a, b) {
  const path = relative(a, b)
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

async function check(store, id, version, ref) {
  const { TSI_INSPECTION_SUBJECT: subject, TSI_INSPECTION_AUDIT_KEY: hex, TSI_INSPECTION_HOME: home,
    TSI_INSPECTION_AUDIT_ROOT: auditRoot, TSI_INSPECTION_EXPECTED_HEAD: expectedHead } = process.env
  if (!/^[0-9a-f]{64}$/.test(hex) || !home || !auditRoot || !/^[1-9][0-9]{0,7}$/.test(version)) throw new Error()
  const source = realpathSync.native(home), base = realpathSync.native(store)
  const log = resolve(auditRoot)
  if ([base, source].some(path => overlaps(path, log) || overlaps(log, path))) throw new Error()
  const read = createInspectionReader({ subject, auditKey: Buffer.from(hex, 'hex'), auditRoot: log,
    expectedHead: expectedHead === 'new' ? null : expectedHead,
    resolveGrant: () => readJson(join(source, 'grant.json')),
    readHead: () => readJson(join(source, 'head.json')) })
  let target
  try { target = inspectionScope(readProject(base, id, Number(version)), ref) }
  catch { target = null }
  return read(target)
}

async function main([command, ...args]) {
  if (command === 'demo' && args.length === 1) return demo(...args)
  if (command === 'check' && args.length === 4) return check(...args)
  if (command === 'verify' && [1, 2].includes(args.length)) return summary(...args)
  throw new Error()
}

try {
  const output = await main(process.argv.slice(2))
  console.log(JSON.stringify(output, null, 2))
  if (output.status && output.status !== 'MATCHED') process.exitCode = 1
} catch {
  console.error('请核对受信配置、输入目录和审计摘要。')
  console.error('inspection demo NEW_DIR | check STORE ID VERSION REF | verify AUDIT_ROOT [EXPECTED_HASH]')
  process.exitCode = 2
}
