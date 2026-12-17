<p align="center">
  <a href="https://www.tsiliang.com/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../docs/brand/tsiliang-wordmark-on-black-v1.2-BW.svg">
      <img src="../docs/brand/tsiliang-wordmark-on-white-v1.2-BW.svg" width="280" alt="TSILIANG website">
    </picture>
  </a>
</p>

<h1 align="center">TSI Chem Harness</h1>
<p align="center">Evidence management and review for chemical R&amp;D and process transfer</p>
<p align="center">
  <strong>English</strong> · <a href="../README.md">简体中文</a>　|　
  <a href="https://www.tsiliang.com/">TSILIANG</a> ·
  <a href="https://github.com/JunfeiXia/TSI-Chem-Harness">GitHub</a> ·
  <a href="https://gitcode.com/tsiliang/TSI-Chem-Harness">GitCode</a>
</p>

**[Getting started](../docs/getting-started.en.md)** · [Install the plugin](#install-the-plugin) · [Workbench](#quick-start) · [Pilot review](../docs/pilot.md) · [Change impact](../docs/impact.md) · [Tool examples](../docs/examples.md) · [Architecture](../docs/framework.md)

## Scope

**Chemical R&D and process transfer.** From a proposed route to a transfer package, teams need to know where a finding came from, when it applies, and what changed. TSI Chem Harness organizes the evidence by project, request and version so researchers, engineers, quality teams, sourcing staff and compliance specialists can review the same records.

**Organic synthesis and fine chemicals.** The current focus is multistep synthesis and batch processes. Connect route branches and material flows to independent experiments, sample measurements, supplier records and candidate production lines. Design assumptions, planned conditions and observed results stay separate. Failed runs, conflicting evidence and checks that could not run remain visible.

**Lab-to-pilot review.** Select a lab snapshot and a specific engineering dossier, then identify the site, line and review window. The review checks process transfer, equipment fit, scheduling, quality, supply and compliance evidence. It identifies missing records and links findings to their sources. When a line or supplier changes, trace the affected steps downstream, check which gaps were resolved and export a transfer package for offline replay.

| Task | Resources |
| --- | --- |
| Define a project, track requests and preserve revisions | [Project guide](../docs/projects.md) · [Project template](../templates/project.json) |
| Explore alternative routes, literature and upstream steps | [Route planning](../docs/planning.md) · [Engineering review](../docs/engineering.md) |
| Define a route, compare lab batches and trace failures | [Lab guide](../docs/lab.md) · [Route template](../templates/lab.json) |
| Import an engineering dossier and compare supplier or line changes | [Excel template](../templates/template.xlsx) · [Import guide](../docs/intake.md) · [Revisions](../docs/revisions.md) |
| Review candidate lines, shared resources and compliance records | [Pilot review](../docs/pilot.md) · [Change impact](../docs/impact.md) · [Scheduling](../docs/lineage.md) |
| Trace supplier changes and verify a transfer package | [Change impact](../docs/impact.md) · [Supplier example](http://127.0.0.1:4196/#impact/IMP4) |
| Reconcile identifiers, inspect data quality and trace dependencies | [Master data](../docs/getting-started.en.md#reconcile-master-data) · [Contract](../docs/master-data.md) · `npm run master -- demo ../master-demo` |
| Keep master data revisions, query lineage and restore a backup | [Local storage](../docs/getting-started.en.md#store-and-restore-master-data) · [Contract](../docs/storage.md) · `npm run storage -- demo ../storage-demo` |
| Check inspection records, revocation and version conflicts | [Read-only adapter](../docs/getting-started.en.md#check-equipment-inspection-records) · [Contract](../docs/inspection.md) · `npm run inspection -- demo ../proof-demo` |
| Locate source records and revisit open issues | [Knowledge base](../docs/knowledge.md) · [Evidence links](../docs/knowledge-links.md) · [Change review](../docs/change.md) |

## Quick start

Install Git, Node.js 24.x (24.9 or later) and npm. Clone from GitHub or use the [GitCode mirror](https://gitcode.com/tsiliang/TSI-Chem-Harness).

```sh
git clone https://github.com/JunfeiXia/TSI-Chem-Harness.git
cd TSI-Chem-Harness
npm run workbench
```

Open the [pilot review](http://127.0.0.1:4196/#pilot/PIL1) and switch between three candidate lines for one project. These fictional examples work offline without DSH, a model key or Python. The workbench and most technical guides are in Chinese. The [English walkthrough](../docs/getting-started.en.md) includes CLI commands and a guide to the status codes.

| Case | Expected status | What to check |
| --- | --- | --- |
| [PIL1](http://127.0.0.1:4196/#pilot/PIL1) | `REVIEWABLE` | The example has supporting records across all six domains. |
| [PIL2](http://127.0.0.1:4196/#pilot/PIL2) | `NEEDS_REVIEW` | An inspection record was withdrawn. Only a receipt is available for the installation review. |
| [PIL3](http://127.0.0.1:4196/#pilot/PIL3) | `CONFLICT` | A site change exposes conflicts in equipment capacity, shared load, batch results and risk documentation. |

Open [change impact](http://127.0.0.1:4196/#impact/IMP4) and switch from IMP4 to IMP5. A supplier change affects T2 directly and T3 through its inputs. T1 retains its evidence. The second view shows how new records resolved four gaps.

Use [linked reports](../docs/getting-started.en.md#trace-a-change-and-verify-a-package) to view the project, lab, pilot and impact records together. Run `npm run project -- audit STORE ID` to compare the project history against its dossier archive.

## Install the plugin

To use [DeepSeek Harness](https://www.deepseek.com/harness/) (DSH), also install pnpm and DSH. Version `0.1.0-alpha.24` was tested with DSH `0.2.2-rc.5`. Open a second terminal in the repository directory and select your shell to install the package into the `web` profile.

**Windows PowerShell**

```powershell
$pkg = npm.cmd pack --silent --ignore-scripts
$tgz = (Resolve-Path -LiteralPath $pkg).Path
dsh plugin --profile web add "$tgz" --offline --ignore-scripts
```

**macOS / Linux**

```sh
pkg=$(npm pack --silent --ignore-scripts)
dsh plugin --profile web add "$PWD/$pkg" --offline --ignore-scripts
```

Run `dsh plugin --profile web list --depth 0` and check for `tsi-chem-harness`. Start or restart DSH with `dsh --profile web` and try this request.

> Call `tsi_chem_pilot_review` for `PIL2`. Which two items need review after the line change? List their source references.

The plugin registers 16 read-only tools by default and 17 with the verified [ORD summary](../docs/ord.md). See [installation troubleshooting](../docs/getting-started.en.md) and [tool parameters](../docs/examples.md).

## Boundaries and development

DSH can read only the built-in public examples and the optional public data summary. The local CLI can save custom fictional projects. The workbench can open exported handoff and review files. Deterministic rules produce the findings. Model assistance cannot change a verdict. `REVIEWABLE` means the example is ready for review. All outputs keep `authorized: false`. The software cannot authorize experiments, determine legal applicability or control equipment.

Use `npm run acceptance` for [P5 acceptance](../docs/acceptance.md), or `npm run check:auto` for automated regression, architecture and distribution checks. Excel import and the full test suite also require Python 3. See the [core API](../src/index.mjs), [contracts](../docs/architecture.md), [benchmarks](../docs/performance.md) and [third-party notices](../THIRD_PARTY.md).

Original code, documentation and fictional examples are licensed under [Apache-2.0](../LICENSE). The TSILIANG wordmark identifies the project’s source.
