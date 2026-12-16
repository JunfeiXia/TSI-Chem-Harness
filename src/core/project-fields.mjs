// SPDX-License-Identifier: Apache-2.0
import { types } from 'node:util'

export const positive = n => Number.isSafeInteger(n) && n >= 1 && n <= 99999999
export const validId = id => typeof id === 'string' && /^[A-Z]{1,4}[0-9]{1,8}$/.test(id)
export const validHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

export function requireValue(ok, message) {
  if (!ok) throw new TypeError(message)
}

// Canonical key order, no getters, implicit fields, prototypes or sparse lists.
export function fields(value, shape) {
  const keys = shape.split(' ')
  const message = '项目字段缺失或与模板不符'
  requireValue(value && !types.isProxy(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).length === keys.length, message)
  return Object.fromEntries(keys.map(k => {
    const item = Object.getOwnPropertyDescriptor(value, k)
    requireValue(item?.enumerable && item.value !== undefined, message)
    return [k, item.value]
  }))
}

export function list(items, max, convert, keyOf = row => row.id ?? row) {
  const message = '项目列表格式或长度不符'
  requireValue(!types.isProxy(items) && Array.isArray(items) && items.length <= max &&
    Reflect.ownKeys(items).length === items.length + 1, message)
  const ids = new Set()
  return Array.from({ length: items.length }, (_, i) => {
    const desc = Object.getOwnPropertyDescriptor(items, String(i))
    requireValue(desc?.enumerable && desc.value !== undefined, message)
    const entry = convert(desc.value)
    const key = keyOf(entry)
    requireValue(!ids.has(key), '项目列表存在重复编号或用途')
    ids.add(key)
    return entry
  }).sort((a, b) => {
    const x = keyOf(a), y = keyOf(b)
    return (x > y) - (x < y)
  })
}

// Examine data descriptors before serializing API inputs. In particular,
// never invoke a supplied getter, Proxy trap or toJSON method.
export function plainData(value, depth = 0) {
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
