// SPDX-License-Identifier: Apache-2.0
import { spawnSync } from 'node:child_process'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reviewDossier } from '../intake.mjs'

const limit = 4 * 1024 * 1024
const reader = fileURLToPath(new URL('../../tools/intake/read_xlsx.py', import.meta.url))

function bytes(path, maxBytes = limit) {
  if (!lstatSync(path).isFile()) throw new Error()
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || !stat.size || stat.size > maxBytes) throw new Error()
    const buffer = Buffer.alloc(stat.size + 1)
    const count = readSync(fd, buffer)
    if (count !== stat.size) throw new Error()
    return buffer.subarray(0, count)
  } finally { closeSync(fd) }
}

export function parseJson(buffer, preserveDecimals = true, reviver) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    // JSON.parse alone silently keeps the last occurrence of a repeated
    // member. Compare decoded names, including escaped equivalents.
    const stack = []
    for (const [token, name] of text.matchAll(/("(?:[^"\\]|\\.)*")\s*:?|[{}\[\]]/g)) {
      if (token === '{' || token === '[') {
        if (stack.length >= 8) throw new Error()
        stack.push(token === '{' ? new Set() : null)
      } else if (token === '}' || token === ']') stack.pop()
      else if (token.endsWith(':')) {
        const key = JSON.parse(name)
        if (stack.at(-1).has(key)) throw new Error()
        stack.at(-1).add(key)
      }
    }
    // Preserve the lexical decimal. Never round an input through IEEE-754.
    const input = JSON.parse(text, !preserveDecimals ? reviver : (key, value, context) => {
      if (typeof value !== 'number') return value
      // In particular, a numeric token must not be treated as a 24-digit evidence key.
      return key === 'scopeKey' ? value : context.source
    })
    return { input }
  } catch { throw new Error('JSON 编码、语法、深度或重复字段错误') }
}

export function readCommandFile(path, reviver, maxBytes = limit) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 128 * 1024 * 1024) throw new Error()
  return parseJson(bytes(path, maxBytes), false, reviver).input
}

function parseExcel(buffer) {
  const python = process.env.TSI_INTAKE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  const result = spawnSync(python, ['-I', '-B', reader], {
    input: buffer, windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024,
  })
  if (result.error || result.status) throw new Error('Excel 读取器不可用，请检查本机 Python 3 环境')
  const parsed = JSON.parse(result.stdout.toString('utf8'))
  if (parsed.error) throw new Error(parsed.error)
  return parsed
}

export class DossierError extends Error {}

// Only messages composed of fixed schema labels and row numbers reach
// the local preview. Never forward filesystem, subprocess or JSON errors.
export function reviewBytes(buffer, format) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > limit ||
      !['xlsx', 'json'].includes(format)) throw new DossierError('仅支持不超过 4 MiB 的 Excel 或 JSON 文件')
  try {
    const { input, locations } = format === 'xlsx' ? parseExcel(buffer) : parseJson(buffer)
    return reviewDossier(input, locations)
  } catch (error) {
    const safe = /^[\u4e00-\u9fffA-Za-z0-9 %()·、，]{1,100}$/.test(error.message) && /[\u4e00-\u9fff]/.test(error.message)
    throw new DossierError(safe ? error.message : '无法读取档案，请核对文件内容')
  }
}

// Only trusted local callers can specify a path. The optional local HTTP
// comparison accepts bytes and cannot read or publish archive revisions.
export function readDossierFile(path) {
  let buffer
  try { buffer = bytes(path) } catch { throw new Error('需要一个不超过 4 MiB 的本机常规文件') }
  return reviewBytes(buffer, extname(path).slice(1).toLowerCase())
}
