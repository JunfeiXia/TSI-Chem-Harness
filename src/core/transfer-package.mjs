// SPDX-License-Identifier: Apache-2.0
import { projectRange } from './projects.mjs'
import { journal } from './revisions.mjs'
import { assemble, verifyTransferPackage } from './transfer-model.mjs'
export { verifyTransferPackage } from './transfer-model.mjs'

export function buildTransferPackage(root, id, from, to) {
  const { records } = projectRange(root, id, from, to, true)
  return assemble(records, from, to)
}

// Require the canonical compact JSON emitted by the CLI. Duplicate names,
// rounding of numeric tokens and extra fields must not survive parsing.
export function verifyTransferFile(path, expectedDigest) {
  const raw = journal.readFile(path)
  const parsed = JSON.parse(raw)
  if (journal.encode(parsed) !== raw) throw new Error('请使用原始交接包文件')
  return verifyTransferPackage(parsed, expectedDigest)
}
