# SPDX-License-Identifier: Apache-2.0
"""Self-contained synthetic checks plus an optional pinned-file regression."""
from hashlib import sha256
import json
import os
from pathlib import Path
import tempfile
import unittest

from ord_schema.proto import reaction_pb2 as pb

from audit import export, read_source, summarize
from records import json_bytes, measurement, normalize


def fixture(identifier="demo", reactants=("A", "B")):
    r = pb.Reaction(reaction_id=identifier)
    for text in reactants:
        component = r.inputs["feed"].components.add(reaction_role=pb.ReactionRole.REACTANT)
        component.identifiers.add(type=pb.CompoundIdentifier.SMILES, value=text)
        component.amount.moles.value = 1
        component.amount.moles.units = pb.Moles.MILLIMOLE
    outcome = r.outcomes.add()
    product = outcome.products.add(is_desired_product=True, reaction_role=pb.ReactionRole.PRODUCT)
    product.identifiers.add(type=pb.CompoundIdentifier.NAME, value="fictional")
    value = product.measurements.add(type=pb.ProductMeasurement.YIELD)
    value.percentage.value = 0
    return r


def normalized(r, index=1):
    return normalize(index, r.reaction_id, r.SerializeToString())


class RecordTests(unittest.TestCase):
    def test_optional_structure_diagnostic_preserves_multiplicity(self):
        from check_structures import canonical, groups, merges
        self.assertEqual(canonical("C"), "C")
        self.assertEqual(groups([("A", "B"), ("A", "B"), ("A", "B", "B")])["distinct"], 2)
        self.assertEqual(merges([("x", "X"), ("x", "X"), ("y", "X")]), 1)

    def test_missing_corrupt_or_mismatched_ids_preserve_row_number(self):
        for outer, payload, reason in [
            ("", fixture().SerializeToString(), "id_missing"),
            ("wrong", fixture().SerializeToString(), "id_mismatch"),
            ("demo", b"\xff", "invalid_payload"), ("demo", None, "invalid_payload")
        ]:
            row = normalize(17, outer, payload)
            self.assertEqual((row["row"], row["status"], row["issues"]),
                             (17, "REJECTED", [reason]))
            self.assertEqual(summarize([row])["counts"]["rejected"], 1)

    def test_zero_is_different_from_a_missing_measurement(self):
        r = fixture()
        row = normalized(r)
        self.assertIn("yield_zero", row["issues"])
        self.assertIn("yield_method_missing", row["issues"])
        r.outcomes[0].products[0].measurements[0].percentage.ClearField("value")
        issues = normalized(r)["issues"]
        self.assertIn("measurement_value_missing", issues)
        self.assertNotIn("yield_zero", issues)

    def test_measures_are_kept_separate_within_each_outcome(self):
        r = fixture()
        first = r.outcomes[0]
        product = first.products[0]
        product.measurements[0].analysis_key = "A"
        first.analyses["A"].type = pb.Analysis.LC
        first.analyses["A"].is_of_isolated_species = False
        for kind in ["YIELD", "PURITY", "AREA"]:
            m = product.measurements.add(type=getattr(pb.ProductMeasurement, kind))
            m.percentage.value = 101 if kind == "YIELD" else 90
        r.outcomes.add().CopyFrom(first)
        r.outcomes[1].analyses["A"].type = pb.Analysis.NMR_1H
        r.outcomes[1].products.add()
        row = normalized(r)
        a, b = row["outcomes"]
        values = a["products"][0]["measurements"]
        self.assertEqual([m["kind"] for m in values], ["YIELD", "YIELD", "PURITY", "AREA"])
        self.assertEqual(values[0]["method"], "LC")
        self.assertIs(values[0]["isolated_species"], False)
        self.assertEqual(b["products"][0]["measurements"][0]["method"], "NMR_1H")
        self.assertIsNone(values[1]["method"])
        self.assertEqual(values[1]["raw"]["percentage"]["value"], 101)
        for code in ["multiple_yields", "percentage_out_of_range", "measurements_missing"]:
            self.assertIn(code, row["issues"])
        summary = summarize([row])
        self.assertEqual(summary["measurement_counts"], {"YIELD": 4, "AREA": 2, "PURITY": 2})
        self.assertEqual(summary["issues"]["percentage_out_of_range"]["rows"], 1)
        self.assertFalse(summary["authorized"])

    def test_unlinked_analysis_other_value_and_invalid_percent(self):
        outcome = fixture().outcomes[0]
        value = outcome.products[0].measurements[0]
        value.analysis_key = "absent"
        value.string_value = "not quantified"
        checked = measurement(value, outcome.analyses, 0)
        self.assertIn("analysis_unresolved", checked["issues"])
        self.assertIn("yield_not_percentage", checked["issues"])
        self.assertEqual(len(outcome.analyses), 0)
        for v in [-1, float("nan"), float("inf")]:
            value.percentage.value = v
            checked = measurement(value, outcome.analyses, 0)
            self.assertIn("percentage_out_of_range", checked["issues"])
            json_bytes(checked)

    def test_ambiguous_inputs_and_missing_measurement_groups(self):
        r = fixture()
        c = r.inputs["feed"].components[0]
        c.amount.moles.value = 0
        c.ClearField("identifiers")
        r.ClearField("outcomes")
        row = normalized(r)
        for code in ["amount_zero_moles", "identity_missing", "outcomes_missing",
                     "reactants_key_unavailable"]:
            self.assertIn(code, row["issues"])
        self.assertNotIn("reactants_key", row)

    def test_multiset_matching_does_not_drop_rows_or_merge_reactions(self):
        rows = [normalized(fixture(), 1), normalized(fixture("other", ("B", "A")), 2),
                normalized(fixture("third", ("A", "B", "B")), 3)]
        summary = summarize(rows)
        self.assertEqual(summary["counts"]["normalized"], 3)
        self.assertEqual(summary["issues"]["repeated_reactants"]["first_rows"], [1, 2])
        self.assertNotIn("duplicate_id", summary["issues"])
        rows.append(dict(rows[0], row=4))
        repeated = summarize(rows)
        self.assertEqual(repeated["issues"]["duplicate_payload"]["rows"], 2)
        self.assertEqual(repeated["issues"]["duplicate_id"]["first_rows"], [1, 4])

    def test_invalid_snapshot_and_existing_report_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            source = folder / "in.parquet"
            source.write_bytes(b"pointer")
            with self.assertRaisesRegex(ValueError, "274285"):
                export(source, folder / "unused")
            self.assertFalse((folder / "unused").exists())
            source.write_bytes(bytes(274285))
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                read_source(source)
            with self.assertRaises(FileExistsError):
                export(source, folder)


@unittest.skipUnless(os.getenv("TSI_ORD_SOURCE"), "Optional ORD file not supplied")
class IntegrationTests(unittest.TestCase):
    def test_structure_check_against_local_snapshot(self):
        from check_structures import check
        result = check(Path(os.environ["TSI_ORD_SOURCE"]))
        self.assertEqual(result["rows"], 750)
        self.assertEqual(result["all"]["occurrences"], 5239)
        self.assertEqual(result["reactants"]["p1_key_mismatches"], 0)
        self.assertEqual(result["reactants"]["raw"]["distinct"], 471)
        self.assertEqual(result["reactants"]["excluded_rows"], 0)
        self.assertFalse(result["authorized"])

    def test_fixed_snapshot_and_all_report_hashes(self):
        source = Path(os.environ["TSI_ORD_SOURCE"])
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "audit"
            digest = export(source, folder)
            manifest = json.loads((folder / "manifest.json").read_bytes())
            for name, expected_digest in manifest["sha256"].items():
                self.assertEqual(sha256((folder / name).read_bytes()).hexdigest(), expected_digest)
            self.assertEqual(manifest["sha256"]["summary.json"], digest)
            rows = [json.loads(line) for line in (folder / "records.jsonl").read_bytes().splitlines()]
            self.assertEqual([r["row"] for r in rows], list(range(1, 751)))
            self.assertEqual(len({r["reaction_id"] for r in rows}), 750)
            self.assertTrue(all(r["status"] == "NORMALIZED" for r in rows))
            computed = summarize(rows)
            self.assertEqual(json_bytes(computed), (folder / "summary.json").read_bytes())
            if os.getenv("TSI_ORD_SUMMARY"):
                self.assertEqual(json_bytes(computed), Path(os.environ["TSI_ORD_SUMMARY"]).read_bytes())


if __name__ == "__main__":
    unittest.main()
