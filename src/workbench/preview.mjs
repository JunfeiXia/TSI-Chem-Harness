// SPDX-License-Identifier: Apache-2.0
import { parentPort, workerData } from 'node:worker_threads'
import { DossierError, reviewBytes } from '../core/intake-file.mjs'
import { diffDossiers } from '../core/revisions.mjs'

const limit = 4 * 1024 * 1024
const invalid = [400, { error: 'invalid_request' }]

// This entry point accepts bytes only. It cannot select a path, open a
// version history, publish a revision or feed data into a model.
function compare(bytes) {
  let items
  try { items = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { return invalid }
  if (!Array.isArray(items) || items.length !== 2 || items.some(item =>
    !Array.isArray(item) || item.length !== 2 || !['json', 'xlsx'].includes(item[0]) ||
    typeof item[1] !== 'string')) return invalid

  const inputs = []
  for (const [index, [format, encoded]] of items.entries()) {
    const buffer = Buffer.from(encoded, 'base64')
    if (buffer.length > limit) return [413, { error: 'request_too_large' }]
    if (!buffer.length || buffer.toString('base64') !== encoded) {
      return [400, { error: 'invalid_dossier', index, message: '文件为空或编码无效' }]
    }
    inputs.push({ buffer, format })
  }
  const reports = []
  for (const [index, { buffer, format }] of inputs.entries()) {
    try { reports.push(reviewBytes(buffer, format)) }
    catch (err) {
      if (!(err instanceof DossierError)) return [503, { error: 'engine_unavailable' }]
      return [400, { error: 'invalid_dossier', index, message: err.message }]
    }
  }
  const [before, after] = reports
  try { return [200, { diff: diffDossiers(before, after), before, after }] }
  catch { return [400, { error: 'incompatible' }] }
}

parentPort.postMessage(compare(workerData))
