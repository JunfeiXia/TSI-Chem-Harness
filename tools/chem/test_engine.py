# SPDX-License-Identifier: Apache-2.0
"""Offline regression checks. Only the Java smoke test needs TSI_OPSIN_JAR."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree as ET

from rdkit import Chem, rdBase
from rdkit.Chem import rdChemReactions

import engine


PROVIDER = Path(__file__).resolve().parents[2] / "src" / "providers" / "molecules.json"
IDENTITIES = {
    "BA": ("benzyl acetate", "QUKGYYKBILRGFE-UHFFFAOYSA-N"),
    "EB": ("ethyl benzoate", "MTZQAGJQAFMTAQ-UHFFFAOYSA-N"),
    "MS": ("methyl salicylate", "OSWPMRLSEDHDFF-UHFFFAOYSA-N"),
    "PA": ("2-phenylethyl acetate", "MDHYEMXUFSJLGV-UHFFFAOYSA-N"),
}


class StructureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = engine.catalog()
        cls.targets = {row["id"]: row for row in cls.data["targets"]}

    def test_published_snapshot(self):
        # Rendering can vary with the RDKit build and platform.
        published = json.loads(PROVIDER.read_text(encoding="utf-8"))
        self.assertEqual(published["version"], "tsi.molecules/1")
        self.assertEqual(set(self.targets), set(IDENTITIES))
        def snapshot(data):
            return json.loads(json.dumps(data), object_hook=lambda o: {
                k: v for k, v in o.items() if k not in {"rdkitVersion", "svg"}
            })

        self.assertEqual(snapshot(published), snapshot(self.data))
        for row in published["targets"]:
            self.assertEqual(row["inchiKey"], IDENTITIES[row["id"]][1])
            for molecule in [row, *(p for r in row["routes"] for p in r["precursors"])]:
                drawing = ET.fromstring(molecule["svg"])
                self.assertEqual(drawing.tag, "{http://www.w3.org/2000/svg}svg")
                self.assertGreater(len(drawing), 0)
                self.assertTrue(all(p.tag == "{http://www.w3.org/2000/svg}path" for p in drawing))
                self.assertNotRegex(molecule["svg"], r"(?i)<\?|script|href|url\(|onload|onclick")

    def test_lookup_and_similarities(self):
        for key, item in self.targets.items():
            hit = engine.match({"smiles": item["smiles"]})
            self.assertEqual(hit["exactId"], key)
            self.assertEqual(hit["query"]["inchiKey"], IDENTITIES[key][1])
            self.assertEqual(hit["similarities"][key], 1)
            self.assertEqual(set(hit["similarities"]), set(IDENTITIES))
            for other, value in hit["similarities"].items():
                self.assertEqual(value, self.targets[other]["similarities"][key])
                if other != key:
                    self.assertTrue(0 <= value < 1)
        alt = engine.match({"smiles": "O=C(OCC1=CC=CC=C1)C"})
        self.assertEqual(alt["exactId"], "BA")
        self.assertEqual(alt["query"]["formula"], self.targets["EB"]["formula"])
        self.assertAlmostEqual(alt["query"]["mw"], 150.177, places=2)
        self.assertNotEqual(alt["query"]["inchiKey"], self.targets["EB"]["inchiKey"])
        other = engine.match({"smiles": "CCO"})
        self.assertIsNone(other["exactId"])
        self.assertNotIn("routes", other)
        self.assertNotIn("routes", other["query"])

    def test_three_distinct_pairs_reconstruct_each_demo_graph(self):
        # A graph round trip checks connectivity only, never chemical feasibility.
        patterns = {"A": "[C:1](=[O:2])[OH]", "B": "[C:1](=[O:2])O[CX4]",
                    "C": "[C:1](=[O:2])OC(=O)"}
        for item in self.targets.values():
            self.assertEqual([r["id"] for r in item["routes"]], ["A", "B", "C"])
            self.assertEqual(len({r["precursors"][0]["inchiKey"] for r in item["routes"]}), 3)
            for route in item["routes"]:
                self.assertEqual(set(route), {"name", "id", "precursors"})
                first, second = route["precursors"]
                self.assertNotIn(item["inchiKey"], (first["inchiKey"], second["inchiKey"]))
                rule = patterns[route["id"]] + ".[OH:3][C:4]>>" + engine.ESTER
                rxn = rdChemReactions.ReactionFromSmarts(rule)
                products = rxn.RunReactants((engine.parse(first["smiles"]), engine.parse(second["smiles"])))
                self.assertEqual({Chem.MolToSmiles(p) for p, in products}, {item["smiles"]})

    def test_invalid_queries(self):
        with rdBase.BlockLogs():
            for text in (23, "", "CCO label", "CCO |x:1|", "\n", "*", "[C:0]", "C.C", "C1.C1",
                         "C~C", "CC(", "C" * 129, "C" * 513):
                with self.subTest(text=text), self.assertRaises(engine.InputError):
                    engine.match({"smiles": text})
        for payload in ({}, [], {"name": "\n"}, {"name": "x" * 161}, {"smiles": "C", "name": "x"}):
            with self.assertRaises(engine.InputError):
                engine.match(payload)

    def test_cli_stdin_and_error_privacy(self):
        command = [sys.executable, "-B", engine.__file__, "match"]
        ok = subprocess.run(command, input=b'{"smiles":"CCO"}', capture_output=True, check=True)
        self.assertEqual(json.loads(ok.stdout)["query"]["formula"], "C2H6O")
        for data in (b'{"smiles":"private?!"}', b"{" * 2049, b'{"smiles":"C","smiles":"O"}'):
            error = subprocess.run(command, input=data, capture_output=True)
            self.assertEqual(error.returncode, 2)
            self.assertEqual(set(json.loads(error.stdout)), {"error"})
            self.assertEqual(error.stderr, b"")
            self.assertNotIn(b"private", error.stdout)

    def test_untrusted_opsin_is_never_run(self):
        with tempfile.TemporaryDirectory() as folder, patch("engine.subprocess.run") as run:
            jar = Path(folder) / "fake.jar"
            with patch.dict(os.environ, TSI_OPSIN_JAR=str(jar)):
                with self.assertRaisesRegex(engine.InputError, "opsin_unavailable"):
                    engine.match({"name": "benzyl acetate"})
                jar.write_bytes(b"x" * engine.OPSIN_BYTES)
                with self.assertRaisesRegex(engine.InputError, "opsin_unverified"):
                    engine.match({"name": "benzyl acetate"})
            run.assert_not_called()

    @unittest.skipUnless(os.environ.get("TSI_OPSIN_JAR"), "optional OPSIN CLI not configured")
    def test_local_opsin(self):
        for key, (name, _) in IDENTITIES.items():
            with self.subTest(name=name):
                result = engine.match({"name": name})
                self.assertEqual(result["exactId"], key)
                self.assertEqual(result["source"], "opsin")
        with self.assertRaisesRegex(engine.InputError, "unresolved_name"):
            engine.match({"name": "wrongzzzzname"})


if __name__ == "__main__":
    unittest.main()
