# SPDX-License-Identifier: Apache-2.0
"""Build a local, separately licensed structural index of the pinned ORD export."""
import argparse
from functools import lru_cache
from hashlib import sha256
import json
import math
from pathlib import Path

from rdkit import Chem, rdBase

from audit import SOURCE
from records import json_bytes


RECORDS_SHA256 = "a72774e9c2974e04775f420437da1524d80ccb4ff7e1553bb3646d72e30fee37"
RECORDS_BYTES = 1578680
RDKIT_VERSION = "2026.09.3"


@lru_cache(maxsize=4096)
def canonical(smiles):
    params = Chem.SmilesParserParams()
    params.allowCXSMILES = False
    params.parseName = False
    mol = Chem.MolFromSmiles(smiles, params)
    if mol is None or not mol.GetNumAtoms():
        raise ValueError("Invalid compound structure")
    code = Chem.MolToSmiles(mol, canonical=True, isomericSmiles=True)
    key = Chem.MolToInchiKey(mol)
    if not code or not key:
        raise ValueError("Missing compound identity")
    return code, key


def identity(compound):
    codes = [i["value"] for i in compound["identifiers"] if i["type"] == "SMILES"]
    if len(codes) != 1:
        raise ValueError("Expected exactly one SMILES identifier")
    smiles, key = canonical(codes[0])
    return {"smiles": smiles, "inchiKey": key}


def measurement(item):
    # Preserve percentages verbatim. Absence, zero and invalid values are distinct.
    raw = item["raw"].get("percentage")
    value = raw.get("value") if raw is not None else None
    issues = set(item["issues"])
    if value is None:
        issues.add("percentage_missing")
    elif type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError("Invalid percentage representation")
    elif not 0 <= value <= 100:
        issues.add("percentage_out_of_range")
    elif item["kind"] == "YIELD" and value == 0:
        issues.add("yield_zero")
    return {"kind": item["kind"], "value": value, "unit": "%" if raw is not None else None,
            "issues": sorted(issues)}


def reaction(row):
    # The pinned snapshot has one outcome and one product per record.
    # A different layout needs a new index version, not first-product selection.
    if row["status"] != "NORMALIZED" or len(row["outcomes"]) != 1:
        raise ValueError("Expected one normalized outcome")
    products = row["outcomes"][0]["products"]
    if len(products) != 1 or not products[0]["desired"] or products[0]["role"] != "PRODUCT":
        raise ValueError("Expected one desired product")
    product = products[0]
    reactants = [identity(c) for c in row["inputs"] if c["role"] == "REACTANT"]
    if not reactants:
        raise ValueError("Missing reactants")
    return {"row": row["row"], "reactionId": row["reaction_id"],
            "product": identity(product), "reactants": reactants,
            "measurements": [measurement(m) for m in product["measurements"]],
            "issues": row["issues"]}


def build(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_size != RECORDS_BYTES:
        raise ValueError("Expected the pinned records.jsonl from tools/ord/audit.py")
    with path.open("rb") as stream:
        data = stream.read(RECORDS_BYTES + 1)
    if sha256(data).hexdigest() != RECORDS_SHA256:
        raise ValueError("ORD records SHA-256 mismatch")
    if rdBase.rdkitVersion != RDKIT_VERSION:
        raise ValueError("Expected RDKit " + RDKIT_VERSION)
    rows = []
    with rdBase.BlockLogs():
        for n, line in enumerate(data.splitlines(), 1):
            row = json.loads(line)
            if (row["row"] != n or row["dataset_id"] != SOURCE["dataset_id"]
                    or row["license"] != SOURCE["license"]):
                raise ValueError("Unexpected source coordinates")
            rows.append(reaction(row))
    if len(rows) != 750 or len({r["reactionId"] for r in rows}) != len(rows):
        raise ValueError("Incomplete or duplicate index")
    source = {k: SOURCE[k] for k in ("credit", "file", "terms", "revision", "sha256", "license")}
    source.update(datasetId=SOURCE["dataset_id"], databaseDoi=SOURCE["database_doi"],
                  projectPaper=SOURCE["project_paper"], relatedStudy=SOURCE["related_study"],
                  recordsSha256=RECORDS_SHA256, rdkitVersion=RDKIT_VERSION,
                  changes="Reactant and product isomeric SMILES and InChIKeys computed locally. "
                          "Retained record locators, measurement percentages and quality flags.")
    return json_bytes({"contract": "tsi.ord.index/1", "source": source, "rows": rows,
                       "synthetic": False, "authorized": False})


def export(path, destination):
    data = build(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("xb") as stream:
        stream.write(data)
    return sha256(data).hexdigest()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("records", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        digest = export(args.records, args.destination)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"ORD index written to {args.destination} | SHA-256 {digest}")
