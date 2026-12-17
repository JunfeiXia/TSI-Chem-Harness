// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
process.chdir(cwd)
const dist = [
  'docs/storage.md', 'src/storage.mjs', 'src/storage-cli.mjs', 'src/storage/files.mjs', 'src/storage/sqlite.mjs',
  'docs/master-data.md', 'src/master-cli.mjs', 'src/master-data.mjs', 'src/master-example.mjs',
  'src/core/master-model.mjs', 'src/workbench/master-report.mjs',
  'docs/inspection.md', 'src/inspection.mjs', 'src/inspection-audit.mjs', 'src/inspection-cli.mjs',
  'docs/acceptance.md', 'src/replay.mjs', 'src/harness.mjs',
  'src/core/revision-model.mjs', 'src/core/project-chain.mjs', 'src/core/transfer-model.mjs',
  'docs/impact.md', 'src/impact.mjs', 'src/core/pilot-impact.mjs', 'src/core/transfer-package.mjs',
  'src/workbench/impact-ui.js', 'src/workbench/impact.css',
  '.github/README.md', 'docs/getting-started.en.md', 'docs/pilot.md', 'src/pilot.mjs',
  'src/core/pilot-model.mjs', 'src/core/pilot-review.mjs', 'src/workbench/pilot-report.mjs',
  'src/workbench/pilot-ui.js', 'src/workbench/pilot.css',
  'docs/lab.md', 'templates/lab.json', 'src/lab.mjs', 'src/core/project-fields.mjs',
  'src/core/lab-model.mjs', 'src/core/lab-review.mjs', 'src/workbench/lab-report.mjs',
  'src/workbench/lab-ui.js', 'src/workbench/lab.css',
  'docs/projects.md', 'templates/project.json', 'src/project-cli.mjs', 'src/project.mjs',
  'src/core/project-model.mjs', 'src/core/projects.mjs', 'src/workbench/project-ui.js', 'src/workbench/project.css',
  'docs/getting-started.md', 'docs/examples.md', 'docs/framework.md',
  'docs/brand/tsiliang-wordmark-on-black-v1.2-BW.svg', 'docs/brand/tsiliang-wordmark-on-white-v1.2-BW.svg',
  'LICENSE', 'README.md', 'THIRD_PARTY.md', 'docs/architecture.md', 'docs/ord.md', 'package.json',
  'src/cli.mjs', 'src/core/handoff.mjs', 'src/core/review.mjs', 'src/dsh/cordis.patch.yml',
  'docs/scaleup.md', 'src/scaleup.mjs', 'src/scaleup-cli.mjs',
  'src/core/transfer.mjs', 'src/core/equipment.mjs', 'src/core/compliance.mjs',
  'src/providers/scaleup.mjs', 'src/providers/equipment.mjs', 'src/providers/compliance.mjs',
  'docs/lineage.md', 'src/lineage.mjs', 'src/lineage-cli.mjs', 'src/providers/lineage.mjs',
  'src/core/ledger.mjs', 'src/core/schedule.mjs',
  'docs/workbench.md', 'tools/chem/engine.py', 'src/chem.mjs', 'src/core/routes.mjs',
  'src/providers/molecules.json', 'src/providers/route-evidence.mjs',
  'src/workbench/app.js', 'src/workbench/cli.mjs', 'src/workbench/page.mjs',
  'src/workbench/server.mjs', 'src/workbench/ui.css',
  'docs/planning.md', 'src/planning.mjs', 'src/core/planner.mjs', 'src/core/precedents.mjs',
  'docs/engineering.md', 'src/engineering.mjs', 'src/core/materials.mjs', 'src/core/plant.mjs',
  'src/providers/materials.mjs', 'src/providers/plant.mjs',
  'src/workbench/engineering-ui.js', 'src/workbench/engineering.css',
  'docs/verification.md', 'docs/verification-model.md', 'docs/adjudication.md', 'docs/dialogue.md',
  'src/core/verification.mjs', 'src/providers/verification.mjs', 'src/verification.mjs',
  'src/workbench/verification-ui.js', 'src/workbench/verification.css',
  'docs/intake.md', 'docs/multilot.md', 'docs/revisions.md',
  'docs/change.md', 'docs/independent.md', 'docs/review-scope.md',
  'src/change.mjs', 'src/change-cli.mjs', 'src/core/review-scope.mjs', 'src/core/independent.mjs',
  'src/core/change-control.mjs', 'src/core/change-store.mjs', 'src/workbench/ballot.mjs',
  'src/workbench/opinion.mjs', 'src/workbench/change-ui.js', 'src/workbench/change.css',
  'src/workbench/change-report.mjs',
  'docs/assistant.md', 'docs/challenge.md', 'docs/desk.md', 'docs/batch.md',
  'docs/trial.md', 'docs/trial-cases.md', 'docs/trial-form.md',
  'docs/knowledge.md', 'docs/ranking.md', 'docs/ranking-eval.md',
  'src/core/knowledge-policy.mjs', 'src/core/auto-benchmark.mjs', 'src/benchmark-cli.mjs',
  'src/core/ranking-policy.mjs', 'src/core/strategies.mjs', 'src/strategies-cli.mjs',
  'src/providers/strategy-snapshot.json', 'src/providers/stress-snapshot.json',
  'docs/knowledge-links.md', 'docs/performance.md', 'docs/focus.md',
  'src/core/knowledge-links.mjs', 'src/core/assisted-ranking.mjs', 'src/core/ranking-focus.mjs',
  'src/providers/focus-snapshot.json', 'src/providers/performance-snapshot.json',
  'docs/stress.md', 'docs/strategies.md', 'docs/multidomain.md',
  'src/workbench/benchmark-ui.js', 'src/workbench/benchmark.css', 'docs/automatic.md',
  'src/core/knowledge.mjs', 'src/providers/knowledge.mjs', 'src/core/ranking.mjs',
  'src/dsh/evidence.mjs', 'src/rank-cli.mjs', 'src/knowledge-cli.mjs',
  'src/workbench/knowledge-data.mjs', 'src/workbench/knowledge-ui.js', 'src/workbench/knowledge.css',
  'src/trial.mjs', 'src/trial-cli.mjs', 'src/providers/trial.mjs',
  'src/core/trial-design.mjs', 'src/core/trial-score.mjs', 'src/trial-store.mjs',
  'src/workbench/trial-form.mjs', 'src/workbench/trial-report.mjs', 'src/workbench/trial.css',
  'src/assist-cli.mjs', 'src/batch.mjs', 'src/batch-cli.mjs', 'src/providers/challenge.mjs',
  'src/core/assistant.mjs', 'src/core/scorecard.mjs', 'src/core/desk.mjs',
  'src/workbench/batch-ui.js', 'src/workbench/batch.css', 'src/workbench/batch-data.mjs',
  'src/workbench/desk.mjs',
  'src/providers/intake.json', 'src/providers/dossier-example.json',
  'src/core/intake-file.mjs', 'src/core/multilot.mjs', 'src/core/revisions.mjs',
  'src/intake.mjs', 'src/dossier.mjs', 'src/dossier-cli.mjs', 'tools/intake/read_xlsx.py',
  'templates/template.xlsx', 'templates/example.xlsx', 'src/workbench/preview.mjs',
  'src/workbench/versions-ui.js', 'src/workbench/versions.css', 'src/workbench/revision-report.mjs',
  'src/providers/steps.json', 'src/providers/literature.mjs', 'src/workbench/plan-ui.js', 'src/workbench/plan.css',
  'src/dsh/index.mjs', 'src/index.mjs', 'src/providers/synthetic.mjs'
]
const repo = [...dist, '.gitattributes', '.gitignore', '.github/workflows/ci.yml',
  'test/storage.test.mjs', 'test/storage-sqlite.test.mjs', 'test/storage-fault.test.mjs', 'tools/evaluation/storage-bench.mjs',
  'scripts/test-automated.mjs', 'scripts/check-architecture.mjs', 'tools/evaluation/storage.mjs',
  'test/master-data.test.mjs', 'test/master-report.test.mjs',
  'test/inspection.test.mjs', 'test/inspection-audit.test.mjs',
  'test/acceptance.test.mjs', 'test/linked-ui.test.mjs',
  'test/impact.test.mjs', 'test/impact-ui.test.mjs',
  'test/pilot.test.mjs', 'test/pilot-ui.test.mjs',
  'test/lab.test.mjs', 'test/lab-ui.test.mjs',
  'test/performance.test.mjs', 'tools/evaluation/performance.mjs', 'test/knowledge-links.test.mjs', 'test/focus.test.mjs',
  'test/projects.test.mjs', 'test/project-ui.test.mjs', 'test/readme.test.mjs', 'test/auto-benchmark.test.mjs',
  'test/strategies.test.mjs', 'test/stress.test.mjs', 'tools/evaluation/stress.mjs',
  'tools/evaluation/ranking.mjs', 'test/ranking.test.mjs', 'test/ranking-eval.test.mjs', 'test/knowledge.test.mjs',
  'package-lock.json', 'scripts/check-distribution.mjs', 'test/core.test.mjs', 'test/dsh.test.mjs',
  'test/scaleup.test.mjs', 'test/equipment.test.mjs', 'test/compliance.test.mjs',
  'test/lineage.test.mjs', 'test/schedule.test.mjs', 'test/blind.test.mjs', 'test/replay.test.mjs',
  'tools/evaluation/blind.mjs', 'tools/evaluation/cases.mjs', 'tools/evaluation/replay.mjs',
  'tools/ord/check_structures.py',
  'tools/chem/build_steps.py', 'tools/chem/test_planner.py', 'tools/ord/index_reactions.py',
  'tools/ord/test_index_reactions.py', 'test/planner.test.mjs', 'test/precedents.test.mjs',
  'test/literature.test.mjs', 'test/planning.test.mjs',
  'test/materials.test.mjs', 'test/plant.test.mjs', 'test/engineering.test.mjs',
  'tools/evaluation/adjudication.mjs', 'tools/evaluation/dialogue.mjs', 'tools/evaluation/sheet.mjs',
  'tools/evaluation/verify.mjs', 'test/adjudication.test.mjs', 'test/dialogue.test.mjs',
  'test/verification.test.mjs', 'test/verification-page.test.mjs', 'test/sheet.test.mjs', 'test/verify.test.mjs',
  'test/intake.test.mjs', 'test/multilot.test.mjs', 'test/revisions.test.mjs', 'test/preview.test.mjs',
  'test/xlsx.test.mjs', 'test/revision-report.test.mjs',
  'test/change.test.mjs', 'test/change-store.test.mjs', 'test/change-report.test.mjs',
  'test/batch.test.mjs', 'test/assistant.test.mjs', 'test/challenge.test.mjs',
  'test/assist-trial.test.mjs', 'test/trial-cases.test.mjs', 'test/trial-form.test.mjs',
  'test/trial-score.test.mjs', 'test/trial-store.test.mjs', 'test/trial-cli.test.mjs',
  'test/desk.test.mjs', 'test/desk-demo.test.mjs', 'tools/evaluation/desk-demo.mjs',
  'test/review-scope.test.mjs', 'test/independent.test.mjs', 'test/opinion.test.mjs',
  'tools/chem/test_engine.py', 'test/routes.test.mjs', 'test/server.test.mjs', 'test/workbench.test.mjs',
  'tools/ord/audit.py', 'tools/ord/records.py', 'tools/ord/requirements.txt', 'tools/ord/test_audit.py']

const exec = (command, args) => execFileSync(command, args, { cwd, encoding: 'utf8' })
const json = file => JSON.parse(readFileSync(file, 'utf8'))
const pkg = json('package.json')
assert.equal(pkg.license, 'Apache-2.0')
const readerDeps = readFileSync('tools/ord/requirements.txt', 'utf8')
  .split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'))
assert.deepEqual(readerDeps, ['ord-schema==0.10.2', 'protobuf==6.33.6', 'pyarrow==26.0.1'],
  'Review offline reader dependencies and notices')
assert.equal(Object.keys(json('package-lock.json').packages).length, 1, 'Review lockfile changes')
for (const key of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies']) {
  assert.equal(Object.keys(pkg[key] ?? {}).length, 0, 'Review any new dependency before distribution')
}
assert.equal(createHash('sha256').update(readFileSync('LICENSE')).digest('hex'),
  'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30', 'Check license text')
for (const path of repo) {
  const parts = path.split('/')
  for (let i = 1; i <= parts.length; i++) {
    assert.ok(!lstatSync(parts.slice(0, i).join('/')).isSymbolicLink(), 'Link in ' + path)
  }
  assert.ok(lstatSync(path).isFile(), path)
}
if (existsSync('.git')) {
  const files = exec('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    .split('\0').filter(Boolean)
  assert.deepEqual([...new Set(files)].sort(), [...repo].sort(), 'Review Git file list')
  assert.ok(!/^120000 /m.test(exec('git', ['ls-files', '-s'])), 'Symlink in Git index')
} else {
  console.warn('No local Git metadata. Verify the repository inventory in a checkout before pushing.')
}
assert.ok(process.env.npm_execpath, 'Run this check via npm run check')
const [pack] = JSON.parse(exec(process.execPath, [
  process.env.npm_execpath, 'pack', '--dry-run', '--ignore-scripts', '--json', '--offline'
]))
assert.deepEqual(pack.files.map(f => f.path).sort(), [...dist].sort(), 'Review npm pack file list')
assert.equal(pack.bundled.length, 0)
console.log('OK | npm files ' + dist.length + ' | expected repository files ' + repo.length +
  ' | npm dependencies 0 | separate reader requirements ' + readerDeps.length)
