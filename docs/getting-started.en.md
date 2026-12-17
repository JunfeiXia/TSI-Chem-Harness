# Getting started with TSI Chem Harness

[English home](../.github/README.md) · [简体中文](getting-started.md) · [Tool examples](examples.md)

## Reconcile master data

Run `npm run master -- demo ../master-demo` with a new directory, then open `../master-demo/report.html` locally. Search for `O3/material/M1` and follow the downstream project `PJ4`. A laboratory entry changed from grams to millilitres. This leaves a quantity conflict that cannot be resolved from the two units alone. Compare the unaffected tenant `O8`. Choose **映射待核** to inspect the unassigned source code.

`input.json` and `grouped.json` describe the same baseline in flat and partitioned formats. `report.json` covers that baseline. The HTML shows the changed snapshot, also saved as `review.json`. Use `npm run master -- verify ../master-demo/changed.json ../master-demo/review.json` to rebuild it. Append a separately retained digest to check the intended version. The HTML contains the entire synthetic report, including records hidden by filters.

The [master data contract](master-data.md) accepts standardized exports representing ERP, MES, LIMS, ELN and QMS. The host supplies authorized inputs. No live system is connected. Identity lookup and lineage queries use a freshly compiled, immutable report. A successful data check never grants access to underlying evidence.

## Store and restore master data

With Node.js 24.9 or later in the 24.x line, use new directories on a trusted local disk that supports hard links. Run `npm run storage -- demo ../storage-demo` and retain the printed `before` and `after` digests separately. Replace `PIN` with `after` below. Compare the first query with the same command using `before`.

```sh
npm run storage -- get ../storage-demo PIN O3 O3/project/PJ4
npm run storage -- trace ../storage-demo PIN O3 O3/material/M1
npm run storage -- backup ../storage-demo PIN ../storage-backup
npm run storage -- restore ../storage-backup PIN ../storage-copy
npm run storage -- verify ../storage-copy PIN
```

PJ4 moves from `READY` to `NEEDS_REVIEW` in O3. The other tenant retains its original revision. The [local storage interface](storage.md) stores canonical synthetic inputs and a chain of manifests. Backups exclude SQLite. A restore regenerates indexes from the complete pinned source history. If only indexes were lost, run `npm run storage -- rebuild ../storage-demo PIN`. Preserve the original files and trusted digest if source verification fails. This opt-in module provides no live connector, authentication or approval.

## Check equipment inspection records

From the package directory, run `npm run inspection -- demo ../proof-demo` with a new output directory. Open `results.json` there. The seven checks cover a valid match, a different project, an offline source, a conflicting version, a revoked grant, a replay of that grant's predecessor and a withdrawn certificate after access is restored. Verify the log with `npm run inspection -- verify ../proof-demo/audit`. Append a separately retained head hash to check for a missing or replaced tail.

The host uses the [inspection subpath](inspection.md) with a trusted identity and a separate read-only provider. Only a current match returns a minimal projection. A failed check keeps the evidence pending. This synthetic exercise leaves the project untouched. It grants no operational approval and exposes no enterprise tools to DSH.

## Explore a fictional project

Use Node.js 24.x (24.9 or later) and npm. From the directory containing `package.json`, run the following command.

```sh
npm run workbench
```

Open [pilot review](http://127.0.0.1:4196/#pilot/PIL2). In the Chinese interface, use the case selector at the top, choose a domain and click **未解决** (open items). Select a finding to view the source IDs and follow-up action. **全部领域** resets the domain filter. To work offline, run `npm run workbench -- --export ../workbench.html` using an unused filename. No credentials or model are needed for these examples.

All three cases use the same fictional lab record. Start with `PIL1` (all six domains covered), switch to `PIL2` (one missing equipment inspection and an installation receipt) and then `PIL3` (four conflicts after changing sites). Use the JSON field names below to follow the examples without reading Chinese.

| Field | Interpretation |
| --- | --- |
| `status` | `REVIEWABLE` means ready to submit for review. `NEEDS_REVIEW` means evidence is incomplete. `CONFLICT` means at least one direct conflict was found. |
| `domains` | `handoff`, `equipment`, `schedule`, `quality`, `supply` and `compliance` are summarized separately. |
| `findings` | Check `status`, `reason` and `refs` for each finding. `BLOCK` takes precedence over `UNKNOWN` or `CONDITIONAL`. Only `PASS` counts as covered. |
| `lab`, `dossier`, `snapshot` | Each identifies a particular version and hash. The lab snapshot and the final project snapshot have different version numbers. |
| `authorized` | Always `false`. Both evaluation fields remain null. |

## Replay and compare

Choose a new directory outside the repository. The demo writes lab input V1 and three pilot inputs V2–V4 along with a local project store, three engineering dossiers and a project overview. The commands work in PowerShell and POSIX shells.

```sh
npm run project -- pilot-demo ../pilot-demo
npm run project -- review ../pilot-demo/store PJ4 3 ../pilot-demo/PIL2.json
npm run project -- review ../pilot-demo/store PJ4 4 ../pilot-demo/PIL3.html
npm run project -- diff ../pilot-demo/store PJ4 2 4
```

Open the HTML report in a browser. In `PIL3`, find `quality_outside` for batch `LB22` and `shared_overbooked` for reservation `RS1`. Batch results are checked individually. To inspect the JSON file locally, choose **打开联审报告** in the pilot view. The browser treats local files as unverified. Rerun `review` against the original store to verify the history. Exports never overwrite an existing file.

## Trace a change and verify a package

Run these commands in the source directory with a fresh output folder.

```sh
npm run project -- impact-demo ../impact-demo
npm run project -- audit ../impact-demo/store PJ4
npm run project -- reports ../impact-demo/store PJ4 5 6 ../impact-linked
npm run project -- impact ../impact-demo/store PJ4 5 6 ../impact-demo/IMP4.json
npm run project -- impact ../impact-demo/store PJ4 6 7 ../impact-demo/IMP5.json
npm run project -- bundle ../impact-demo/store PJ4 2 7 ../impact-demo/transfer.json
npm run project -- verify-bundle ../impact-demo/transfer.json
```

The audit should return `COMPLETE` for the demo. `DETACHED` means some linked dossier versions are missing from the separate archive. In [Projects](http://127.0.0.1:4196/#project/2), click **关联四份报告** and select the four JSON files from `impact-linked` together. This binds the lab handoff to the selected pilot version. The browser checks their references and three report digests. Keep the original history for full replay.

In [IMP4](http://127.0.0.1:4196/#impact/IMP4), check `directSteps` for T2, `downstreamSteps` for T3 and `gaps.opened` for four issues. The next comparison shows four explicit passes. A missing check is never counted as resolved. In DSH, ask `tsi_chem_pilot_impact` for `{"caseId":"IMP4"}`.

The transfer file includes **all project snapshots through the end version**, even records earlier than the comparison. Keep it local. Do not upload it to a model or commit it. `verify-bundle` replays the history without the original store. To check against a known copy, append the independently retained `digest` from the export receipt to the verification command. `pinned: true` confirms that match. This is an integrity check, not a digital signature or an approval.

## Install in DeepSeek Harness

Install DSH and pnpm first. Check `node -v`, `npm -v`, `pnpm -v` and `dsh --help`. Use the [installation commands](../.github/README.md#install-the-plugin) for your shell. The package for this version is `tsi-chem-harness-0.1.0-alpha.24.tgz`. If you already have the trusted archive, pass its absolute path directly to `dsh plugin --profile web add` with `--offline --ignore-scripts`.

1. Run `dsh plugin --profile web list --depth 0` and check the package name and version.
2. Start or restart `dsh --profile web`. If using another profile, use its name for all three commands. Offline installation does not configure a model.
3. In a configured session ask DSH to call `tsi_chem_pilot_review` with `{"caseId":"PIL2"}`. The response should contain `NEEDS_REVIEW` and two `unresolved` items. For the full local report, run `npm run project -- pilot PIL2`.

If a tool is missing, check that you installed the packed plugin into the active profile. A repository source ZIP must be extracted and packed first. The optional ORD tool requires a verified local summary. The standard set of 16 tools works without it. Use the CLI for your own fictional inputs. The pilot review tool accepts three built-in cases. The change impact tool accepts five.

See the [pilot input reference](pilot.md) and [project versioning guide](projects.md) in Chinese. The examples test evidence handling. They do not predict scale-up performance, determine regulatory compliance or authorize operations.
