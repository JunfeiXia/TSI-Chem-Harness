// SPDX-License-Identifier: Apache-2.0
// Parse the Node ESM graph without running CLI entry points. Browser scripts
// assembled by buildPage are covered separately by offline workbench tests.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { posix as path } from 'node:path'
import { SourceTextModule } from 'node:vm'

const modules = readdirSync('src', { recursive: true }).filter(file => file.endsWith('.mjs'))
  .map(file => 'src/' + file.replaceAll('\\', '/')).sort()
const graph = new Map()
const read = file => readFileSync(file, 'utf8')
for (const file of modules) {
  const source = read(file)
  const parsed = new SourceTextModule(source, { identifier: file })
  const requests = parsed.moduleRequests?.map(r => r.specifier) ?? [...parsed.dependencySpecifiers]
  const lazy = [...source.matchAll(/\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g)]
  assert.equal(lazy.length, source.match(/\bimport\s*\(/g)?.length ?? 0, 'Review computed imports in ' + file)
  for (const match of lazy) requests.push(match[2])
  const targets = new Set()
  for (const specifier of requests) {
    if (isBuiltin(specifier)) {
      assert.ok(specifier.startsWith('node:'), specifier)
      targets.add(specifier)
      continue
    }
    assert.match(specifier, /^\.{1,2}\//, 'Unexpected dependency in ' + file)
    const target = path.join(path.dirname(file), specifier)
    assert.ok(modules.includes(target) || (target.endsWith('.json') &&
      (target === 'package.json' || target.startsWith('templates/') || target.startsWith('src/providers/'))),
      'Dependency outside runtime in ' + file + ' → ' + target)
    assert.ok(existsSync(target), target)
    if (file.startsWith('src/core/')) {
      assert.doesNotMatch(target, /^src\/(?:dsh|workbench)\/|-cli\.mjs$|^src\/index\.mjs$/, file)
    }
    targets.add(target)
  }
  graph.set(file, targets)
}

function reachable(file, visited = new Set(), stack = []) {
  if (stack.includes(file)) throw new Error('Circular import ' + [...stack, file].join(' → '))
  if (visited.has(file)) return visited
  visited.add(file)
  for (const target of graph.get(file) ?? []) reachable(target, visited, [...stack, file])
  return visited
}
const all = new Set()
for (const file of modules) reachable(file, all)
const pkg = JSON.parse(read('package.json'))
const entry = name => pkg.exports[name].replace(/^\.\//, '')
assert.equal(entry('.'), 'src/dsh/index.mjs')
assert.equal(entry('./replay'), 'src/replay.mjs')
assert.equal(entry('./core'), 'src/index.mjs')
assert.equal(entry('./inspection'), 'src/inspection.mjs')
assert.equal(entry('./master-data'), 'src/master-data.mjs')
for (const name of ['.', './core', './replay', './inspection']) {
  for (const file of reachable(entry(name))) {
    assert.doesNotMatch(file, /^src\/(?:workbench\/|core\/)?master(?:-|\.)/, name)
  }
}
for (const name of ['.', './core', './replay']) {
  const visible = reachable(entry(name))
  for (const file of ['src/inspection.mjs', 'src/inspection-audit.mjs', 'src/inspection-cli.mjs']) {
    assert.ok(!visible.has(file), name + ' must not load the inspection adapter')
  }
}
assert.deepEqual(Object.keys(pkg.exports).sort(), ['.', './core', './inspection', './master-data', './package.json', './replay', './storage'])
assert.equal(entry('./storage'), 'src/storage.mjs')
for (const name of ['.', './core', './replay', './inspection', './master-data']) {
  for (const file of reachable(entry(name))) {
    assert.doesNotMatch(file, /^src\/storage[./]|^node:sqlite$/, name)
  }
}
const pure = ['node:crypto', 'node:util']
function check(name, allowed) {
  const closure = [...reachable(entry(name))]
  for (const file of closure) {
    if (file.startsWith('node:')) assert.ok(allowed.includes(file), name + ' → ' + file)
    else assert.doesNotMatch(file, /^(?:src\/(?:workbench\/|index\.mjs|core\/(?:projects|revisions|transfer-package|change-store)\.mjs))|-cli\.mjs$/, name)
    if (['./replay', './master-data', './storage'].includes(name)) {
      assert.doesNotMatch(file, /^src\/(?:dsh|providers)\/.+\.mjs$|^templates\//, name)
    }
  }
  return { modules: closure.filter(f => graph.has(f)).length,
    builtins: closure.filter(f => f.startsWith('node:')).sort() }
}
const dsh = check('.', [...pure, 'node:fs', 'node:path'])
const replay = check('./replay', pure)
const master = check('./master-data', pure)
const storage = check('./storage', [...pure, 'node:fs', 'node:path', 'node:sqlite'])
const inspection = check('./inspection', [...pure, 'node:fs', 'node:path'])
console.log(JSON.stringify({ contract: 'tsi.architecture-check/1', status: 'PASS', nodeModules: modules.length,
  edges: [...graph.values()].reduce((n, deps) => n + deps.size, 0), cycles: 0, dsh, replay, inspection, master, storage,
  authorized: false, humanEvaluation: null, simulatedReview: null }))
