# SPDX-License-Identifier: Apache-2.0
"""Independent connectivity checks on the upstream structure hypotheses."""
import json
from pathlib import Path
import unittest

from rdkit import Chem
from rdkit.Chem import rdChemReactions

from build_steps import build_steps, disconnect
from engine import parse


PROVIDERS = Path(__file__).resolve().parents[2] / "src" / "providers"
FORWARD = {
    "acid-from-alcohol": "[CH2:1][OH:2]>>[C:1](=[O:2])O",
    "donor-ester": "[C:1](=[O:2])[OH].[OH:3][CX4:4]>>[C:1](=[O:2])[O:3][C:4]",
    "symmetric-anhydride":
        "[C:1](=[O:2])[OH:3].[C:4](=[O:5])O>>[C:1](=[O:2])[O:3][C:4](=[O:5])",
}


class PlannerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.published = json.loads((PROVIDERS / "steps.json").read_text(encoding="utf-8"))

    def test_offline_generation_reproduces_structures_and_edges(self):
        def chemical_data(snapshot):
            # Coordinates can change across builds.
            return snapshot["steps"], [
                {k: v for k, v in m.items() if k != "svg"} for m in snapshot["molecules"]
            ]

        self.assertEqual(self.published["version"], "tsi.steps/1")
        self.assertEqual(chemical_data(self.published), chemical_data(build_steps()))
        (extra,) = self.published["molecules"]
        self.assertEqual(extra["inchiKey"], "CQRYARSYNCAZFO-UHFFFAOYSA-N")
        self.assertEqual(extra["formula"], "C7H8O2")
        self.assertTrue(extra["svg"].startswith("<svg "))

    def test_all_nine_upstream_edges_reconstruct_the_catalogue_products(self):
        dataset = json.loads((PROVIDERS / "molecules.json").read_text(encoding="utf-8"))
        molecules = {m["inchiKey"]: m["smiles"] for t in dataset["targets"]
                     for r in t["routes"] for m in r["precursors"]}
        molecules.update({m["inchiKey"]: m["smiles"] for m in self.published["molecules"]})
        donors = {r["precursors"][0]["inchiKey"] for t in dataset["targets"] for r in t["routes"]}
        self.assertEqual(len(self.published["steps"]), 9)
        self.assertEqual({s["product"] for s in self.published["steps"]}, donors)
        for step in self.published["steps"]:
            with self.subTest(product=step["product"]):
                reactants = tuple(parse(molecules[key]) for key in step["inputs"])
                forward = rdChemReactions.ReactionFromSmarts(FORWARD[step["template"]])
                ((product,),) = forward.RunReactants(reactants)
                Chem.SanitizeMol(product)
                self.assertEqual(Chem.MolToSmiles(product), molecules[step["product"]])
                self.assertEqual(Chem.MolToInchiKey(product), step["product"])

    def test_failed_and_nonunique_disconnections_are_rejected(self):
        rule = "[C:1](=[O:2])[OH]>>[CH2:1][OH:2]"
        for code in ("CCO", "O=C(O)C(C)CCC(=O)O"):
            with self.assertRaisesRegex(ValueError, "ambiguous_or_missing_cut"):
                disconnect(rule, code)


if __name__ == "__main__":
    unittest.main()
