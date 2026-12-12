# SPDX-License-Identifier: Apache-2.0
"""Read one pinned ORD snapshot locally. No network, model, or external service calls."""
import argparse
from collections import Counter
from hashlib import sha256
from importlib.metadata import version
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq

from records import json_bytes, mark_duplicates, normalize

DATASET = "ord_dataset-00005539a1e04c809a9a78647bea649c"
COMMIT = "0a67aeb4a325f1c9dcbed516474416dd43068816"
DIGEST = "bf1686ca6edac300a61acb5a5ee006ab5fd61007962ae19062b3d3c7879f84a9"
SOURCE = {
    "dataset_id": DATASET, "revision": COMMIT, "sha256": DIGEST,
    "file": f"https://github.com/open-reaction-database/ord-data/blob/{COMMIT}/data/00/{DATASET}.parquet",
    "credit": "Open Reaction Database Project, The Open Reaction Database, 750 AstraZeneca ELN dataset",
    "database_doi": "https://doi.org/10.5281/zenodo.4321713",
    "project_paper": "https://doi.org/10.1021/jacs.1c09820",
    "related_study": "Saebi et al. (2021), https://doi.org/10.26434/chemrxiv.14589498.v2",
    "license": "CC-BY-SA-4.0", "terms": "https://creativecommons.org/licenses/by-sa/4.0/",
    "changes": "Selected fields, structured measurements, issue flags and counts computed locally.",
}
TITLES = {
    "yield_method_missing": "收率缺少关联的结构化分析方法",
    "yield_isolation_unknown": "收率所用分析未注明是否针对分离物",
    "percentage_out_of_range": "百分数超出 0–100 范围",
    "yield_zero": "收率原值为零",
    "amount_zero_volume": "输入体积为零",
    "amount_zero_moles": "输入物质的量为零",
    "repeated_reactants": "相同反应物字符串组合出现多次",
    "duplicate_id": "记录 ID 重复",
    "duplicate_payload": "原始载荷重复",
}


def read_source(path):
    # Verify before deserializing. Parse the same bytes that were hashed.
    if not path.is_file() or path.stat().st_size != 274285:
        raise ValueError("Expected the pinned ORD Parquet file (274285 bytes), not a pointer")
    content = path.read_bytes()
    if sha256(content).hexdigest() != DIGEST:
        raise ValueError("ORD file SHA-256 mismatch")
    table = pq.ParquetFile(pa.BufferReader(content))
    metadata = table.schema_arrow.metadata or {}
    if (metadata.get(b"ord.dataset_id") != DATASET.encode() or
            metadata.get(b"ord.schema_version") != b"1" or table.metadata.num_rows != 750):
        raise ValueError("Unexpected ORD snapshot metadata")
    rows = []
    for batch in table.iter_batches(columns=["reaction_id", "reaction"], batch_size=100):
        for row in batch.to_pylist():
            rows.append(normalize(len(rows) + 1, row["reaction_id"], row["reaction"]))
    if len(rows) != table.metadata.num_rows:
        raise ValueError("Missing source rows")
    return rows


def summarize(rows):
    duplicates = mark_duplicates(rows)
    counts = Counter(rows=len(rows), normalized=0, rejected=0, materials=0, products=0)
    kinds, flags = Counter(), Counter()
    for row in rows:
        counts[row["status"].lower()] += 1
        flags.update(set(row["issues"]))
        counts["materials"] += len(row.get("inputs", []))
        for outcome in row.get("outcomes", []):
            counts["products"] += len(outcome["products"])
            for product in outcome["products"]:
                kinds.update(m["kind"] for m in product["measurements"])
    return {
        "contract": "tsi.ord.summary/1", "source": SOURCE,
        "synthetic": False, "authorized": False, "scope": "record_quality_only",
        "counts": dict(counts), "measurement_counts": dict(kinds), "duplicates": duplicates,
        "issues": {code: {"rows": n, "first_rows": [r["row"] for r in rows if code in r["issues"]][:6],
                          "label": TITLES.get(code, code)} for code, n in flags.items()},
        "interpretation": [
            "行号从 1 开始，同一行可以有多个问题。结构化分析缺失时不推断收率口径。",
            "零值保留待核，不能直接标为失败。超范围原值不截断。",
            "反应物组合按原始 SMILES 字符串排序并保留重数。相同组合不代表重复实验。",
            "本报告只核查记录，不作收率排名、工艺推断或试验放行。"
        ]
    }


def markdown(summary):
    c, d, s = summary["counts"], summary["duplicates"], summary["source"]
    lines = [
        "# ORD 反应记录审查报告", "",
        f"共 {c['rows']} 行，规范化 {c['normalized']} 行，拒绝 {c['rejected']} 行。"
        f"包含 {c['materials']} 个输入组分、{c['products']} 个产物、"
        f"{sum(summary['measurement_counts'].values())} 个测量值。", "",
        "| 核查事项 | 涉及行数 | 示例行号（最多 6 行） |", "|---|---:|---|",
    ]
    for code, issue in sorted(summary["issues"].items()):
        examples = "、".join(map(str, issue["first_rows"]))
        lines.append(f"| {issue['label']} | {issue['rows']} | {examples} |")
    lines.extend(["", f"原始 ID 共 {d['reaction_id']['distinct']} 种，"
                  f"原始载荷共 {d['payload_sha256']['distinct']} 种。"
                  f"反应物组合共 {d['reactants_key']['distinct']} 种，"
                  f"其中 {d['reactants_key']['repeated_groups']} 种出现多次。", "",
                  *["- " + line for line in summary["interpretation"]], "",
                  "逐行证据见 [records.jsonl](records.jsonl)，第 N 行对应原始文件第 N 行。"
                  "核查时先查看原件与分析记录，再决定能否跨批比较。", "",
                  "## 数据来源与许可", "", s["credit"], "",
                  f"[原始文件]({s['file']}) · [ORD]({s['database_doi']}) · "
                  f"[数据库论文]({s['project_paper']}) · [许可 {s['license']}]({s['terms']})", "",
                  s["related_study"], "", s["changes"], "", "SHA-256 `" + s["sha256"] + "`", ""])
    return "\n".join(lines)


def export(path, destination):
    if destination.exists():
        raise FileExistsError("Choose a new report directory; existing output is never replaced")
    rows = read_source(path)
    report = summarize(rows)
    summary = json_bytes(report)
    outputs = {
        "records.jsonl": b"".join(json_bytes(dict(r, dataset_id=DATASET, license=SOURCE["license"]))
                                  for r in rows),
        "review.md": markdown(report).encode("utf-8"),
        "summary.json": summary,
    }
    outputs["manifest.json"] = json_bytes({
        "source": SOURCE, "contract": "tsi.ord.records/1",
        "reader": {p: version(p) for p in ("ord-schema", "pyarrow", "protobuf")},
        "sha256": {name: sha256(data).hexdigest() for name, data in outputs.items()}
    })
    destination.mkdir(parents=True, exist_ok=False)
    for name, data in outputs.items():
        with (destination / name).open("xb") as stream:
            stream.write(data)
    return sha256(summary).hexdigest()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        digest = export(args.source, args.destination)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"Report written to {args.destination} | summary SHA-256 {digest}")
