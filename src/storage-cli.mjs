// SPDX-License-Identifier: Apache-2.0
import { readCommandFile } from './core/intake-file.mjs'
import { flags } from './core/master-model.mjs'
import { masterExample } from './master-example.mjs'
import { backupStorage, openStorage, publishStorage, rebuildStorage, restoreStorage,
  storageHead, storageInput, verifyStorage } from './storage.mjs'

function read(path) {
  return readCommandFile(path, (_, value, context) => {
    if (typeof value === 'number' && (!Number.isSafeInteger(value) || String(value) !== context.source)) throw new Error()
    return value
  }, 64 * 1024 * 1024)
}

function command([action, root, ...args]) {
  const [pin, tenant, key, state, cursor, limit] = args
  if (!root) throw new Error()
  if (action === 'head' && !args.length) return storageHead(root)
  if (action === 'demo' && !args.length) {
    const { input, changed } = masterExample()
    const first = publishStorage(root, [input], null)
    const second = publishStorage(root, [changed], first.digest)
    return { contract: 'tsi.storage-demo/1', ...flags, before: first.digest, after: second.digest,
      changed: second.changed, verification: verifyStorage(root, second.digest) }
  }
  if (action === 'publish' && args.length >= 2 && args.length <= 1001) {
    return publishStorage(root, args.slice(1).map(read), pin === 'new' ? null : pin)
  }
  if (args.length === 1 && action === 'verify') return verifyStorage(root, pin)
  if (args.length === 1 && action === 'rebuild') return rebuildStorage(root, pin)
  if (args.length === 2 && action === 'backup') return backupStorage(root, args[1], pin)
  if (args.length === 2 && action === 'restore') return restoreStorage(root, args[1], pin)
  if (args.length === 2 && action === 'input') return storageInput(root, tenant, pin)
  if ((args.length === 3 && ['get', 'trace'].includes(action)) ||
      (args.length >= 2 && args.length <= 6 && action === 'list')) {
    const db = openStorage(root, tenant, pin)
    try {
      if (action === 'trace') return db.trace(key)
      const ref = { ...flags, digest: pin, version: db.version, tenant, reportDigest: db.reportDigest }
      if (action === 'get') return { contract: 'tsi.storage-object/1', ...ref, entity: db.get(key) }
      if (limit !== undefined && !/^[1-9][0-9]{0,3}$/.test(limit)) throw new Error()
      return { contract: 'tsi.storage-page/1', ...ref,
        rows: db.list(key === '-' ? null : key, state === '-' ? null : state,
          cursor === '-' ? '' : cursor, limit === undefined ? undefined : Number(limit)) }
    } finally { db.close() }
  }
  throw new Error()
}

try {
  console.log(JSON.stringify(command(process.argv.slice(2))))
} catch (error) {
  console.error(error.code === 'STALE' ? '存储版本冲突，请核对 head 和原请求，勿直接覆盖。' :
    '操作未确认。请核对命令、目录、输入与保存的摘要，必要时先检查 head，再核验或恢复。参见 docs/storage.md。')
  process.exitCode = error.code === 'STALE' ? 3 : 2
}
