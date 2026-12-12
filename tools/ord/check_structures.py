# SPDX-License-Identifier: Apache-2.0
"""Offline RDKit check for the pinned ORD file. Emit only aggregate JSON."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path
import sys

from rdkit import Chem, rdBase

from audit import SOURCE, read_source
from records import json_bytes


def canonical(text):
    try:
        mol = Chem.MolFromSmiles(text, sanitize=True)
        if mol is not None and mol.GetNumAtoms():
            return Chem.MolToSmiles(mol, canonical=True, isomericSmiles=True)
    except (ValueError, RuntimeError, OverflowError):
        pass
    return None


def merges(pairs):
    originals = defaultdict(set)
    for original, key in pairs:
        originals[key].add(original)
    return sum(len(values) > 1 for values in originals.values())


def structure_counts(entries):
    return {
        "occurrences": len(entries),
        "parse_failed": sum(first is None for _, first, _ in entries),
        "reparse_failed": sum(first is not None and second is None
                              for _, first, second in entries),
        "roundtrip_changed": sum(second is not None and first != second
                                 for _, first, second in entries),
        "roundtrip_stable": sum(first is not None and first == second
                                for _, first, second in entries),
        "rewritten": sum(first is not None and raw != first for raw, first, _ in entries),
        "distinct_raw": len({raw for raw, _, _ in entries}),
        "distinct_canonical": len({first for _, first, _ in entries if first is not None}),
        "merged_groups": merges((raw, first) for raw, first, _ in entries if first is not None),
    }


def groups(keys):
    counts = Counter(keys)
    repeated = [n for n in counts.values() if n > 1]
    return {"rows": counts.total(), "distinct": len(counts), "repeated_groups": len(repeated),
            "rows_in_groups": sum(repeated), "largest_group": max(counts.values(), default=0)}


def check(path):
    rows = read_source(path)  # Verify bytes and metadata before parsing.
    inputs, products, pairs = [], [], []
    ambiguous = mismatches = 0
    # RDKit diagnostics can include the input structure. Keep them out of logs.
    with rdBase.BlockLogs():
        for row in rows:
            reactants = []
            outputs = [p for o in row.get("outcomes", []) for p in o["products"]]
            for items, entries in [(row.get("inputs", []), inputs), (outputs, products)]:
                for item in items:
                    values = [i["value"] for i in item["identifiers"]
                              if i.get("type") == "SMILES" and i.get("value", "").strip()]
                    if len(values) != 1:
                        ambiguous += 1
                    for text in values:
                        first = canonical(text)
                        entries.append((text, first, canonical(first) if first else None))
                    if entries is inputs and item["role"] == "REACTANT":
                        reactants.append(entries[-1] if len(values) == 1 else None)

            # Retain multiplicity and compare exactly the same rows on both sides.
            if not reactants or not all(reactants):
                continue
            raw = tuple(sorted(text for text, _, _ in reactants))
            if sha256(json_bytes(raw)).hexdigest() != row.get("reactants_key"):
                mismatches += 1
                continue
            if all(first is not None and first == again for _, first, again in reactants):
                pairs.append((raw, tuple(sorted(first for _, first, _ in reactants))))
    return {
        "contract": "tsi.ord.structures/1", "authorized": False, "synthetic": False,
        "source": dict(SOURCE, changes="Local RDKit round-trip counts and reactant grouping comparison."),
        "rdkit_version": rdBase.rdkitVersion,
        "scope": "Sanitized canonical isomeric SMILES round-trip only. No identity adjudication.",
        "rows": len(rows), "rejected": sum(r["status"] == "REJECTED" for r in rows),
        "components_without_one_smiles": ambiguous,
        "inputs": structure_counts(inputs), "products": structure_counts(products),
        "all": structure_counts(inputs + products),
        "reactants": {
            "excluded_rows": len(rows) - len(pairs), "p1_key_mismatches": mismatches,
            "raw": groups(raw for raw, _ in pairs),
            "canonical": groups(key for _, key in pairs),
            "rewritten_rows": sum(raw != key for raw, key in pairs),
            "merged_groups": merges(pairs),
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    try:
        result = check(args.source)
    except (OSError, ValueError):
        parser.error("Expected the locally verified ORD snapshot")
    sys.stdout.buffer.write(json_bytes(result))
