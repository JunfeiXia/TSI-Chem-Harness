# SPDX-License-Identifier: Apache-2.0
"""Synthetic unit tests plus an opt-in replay from the original public file."""
from hashlib import sha256
import json
import os
from pathlib import Path
import tempfile
import unittest

import audit
import index_reactions as index


def compound(smiles, role="REACTANT"):
    return {"role": role, "identifiers": [{"type": "SMILES", "value": smiles}]}


def fixture():
    product = dict(compound("CCO", "PRODUCT"), desired=True, measurements=[])
    return {"status": "NORMALIZED", "row": 2, "reaction_id": "fictional",
            "inputs": [compound("O"), compound("O"), compound("CO", "REAGENT")],
            "outcomes": [{"products": [product]}], "issues": ["demo"]}


class StructuralIndexTests(unittest.TestCase):
    def test_identity_and_projection(self):
        self.assertEqual(index.canonical("OCC"), index.canonical("CCO"))
        self.assertNotEqual(index.canonical("C[C@H](F)O"), index.canonical("C[C@@H](F)O"))
        row = index.reaction(fixture())
        self.assertEqual([r["smiles"] for r in row["reactants"]], ["O", "O"])
        self.assertEqual(row["measurements"], [])
        self.assertEqual(row["reactionId"], "fictional")
        self.assertEqual(row["row"], 2)
        self.assertEqual(row["issues"], ["demo"])
        self.assertNotIn("inputs", row)

    def test_reject_ambiguous_and_incomplete_records(self):
        for origin in ([], [compound("")], [compound("O", "REAGENT")],
                       [{"role": "REACTANT", "identifiers": []}]):
            with self.assertRaises(ValueError):
                index.reaction(dict(fixture(), inputs=origin))
        for field in ("outcomes", "products", "identifiers"):
            row = fixture()
            items = {"outcomes": row["outcomes"], "products": row["outcomes"][0]["products"],
                     "identifiers": row["inputs"][0]["identifiers"]}[field]
            items.append(items[0])
            with self.assertRaises(ValueError):
                index.reaction(row)

    def test_measurement_types_and_flags(self):
        def measure(raw, kind="YIELD"):
            return index.measurement({"kind": kind, "issues": ["demo"], "raw": raw})
        self.assertIsNone(measure({})["value"])
        self.assertIn("percentage_missing", measure({"percentage": {}})["issues"])
        self.assertIn("yield_zero", measure({"percentage": {"value": 0}})["issues"])
        self.assertEqual(measure({"percentage": {"value": 0}}, "AREA"),
                         {"kind": "AREA", "value": 0, "unit": "%", "issues": ["demo"]})
        high = measure({"percentage": {"value": 150}})
        self.assertEqual(high["value"], 150)
        self.assertIn("percentage_out_of_range", high["issues"])
        for bad in (True, "0", float("inf")):
            with self.assertRaises(ValueError):
                measure({"percentage": {"value": bad}})

    def test_reject_unverified_records_before_parsing(self):
        with tempfile.TemporaryDirectory() as folder:
            source, dest = Path(folder, "records.jsonl"), Path(folder, "index.json")
            source.write_bytes(b"{}")
            with self.assertRaisesRegex(ValueError, "pinned"):
                index.export(source, dest)
            source.write_bytes(b"x" * index.RECORDS_BYTES)
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                index.export(source, dest)
            self.assertFalse(dest.exists())

    @unittest.skipUnless(os.getenv("TSI_ORD_SOURCE"), "Optional ORD file not supplied")
    def test_end_to_end_local_index(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder, "audit")
            audit.export(Path(os.environ["TSI_ORD_SOURCE"]), out)
            dest = Path(folder, "index.json")
            digest = index.export(out / "records.jsonl", dest)
            data = dest.read_bytes()
            self.assertEqual(digest, sha256(data).hexdigest())
            self.assertEqual(digest, "ecef4908742fc08d11bdf1d9bdf033758f0985c6d02432b5c812fc6508284e38")
            result = json.loads(data)
            self.assertFalse(result["authorized"])
            self.assertFalse(result["synthetic"])
            self.assertEqual(result["source"]["recordsSha256"], index.RECORDS_SHA256)
            rows = result["rows"]
            self.assertEqual([r["row"] for r in rows], list(range(1, 751)))
            self.assertEqual(sum("yield_zero" in r["issues"] for r in rows), 134)
            self.assertEqual(sum("percentage_out_of_range" in r["issues"] for r in rows), 6)
            with self.assertRaises(FileExistsError):
                index.export(out / "records.jsonl", dest)
            if os.getenv("TSI_ORD_INDEX"):
                self.assertEqual(data, Path(os.environ["TSI_ORD_INDEX"]).read_bytes())


if __name__ == "__main__":
    unittest.main()
