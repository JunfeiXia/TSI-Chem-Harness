# SPDX-License-Identifier: Apache-2.0
"""Generate only missing structures and upstream edges for the four fixed demos."""
import json
import sys

from rdkit import Chem, rdBase
from rdkit.Chem import rdChemReactions

import engine


# Each rule describes molecular connectivity. No procedure or mass balance is implied.
RULES = {
    "A": ("acid-from-alcohol", "醇氧化", "[C:1](=[O:2])[OH]>>[CH2:1][OH:2]"),
    "B": ("donor-ester", "供体酯形成", engine.ESTER + ">>[C:1](=[O:2])O.[OH:3][C:4]"),
    "C": ("symmetric-anhydride", "对称酸酐形成",
          "[C:1](=[O:2])[O:3][C:4](=[O:5])>>[C:1](=[O:2])[OH:3].[C:4](=[O:5])O"),
}
EXTRA_NAMES = {"OCc1ccccc1O": "邻羟基苄醇"}


def disconnect(rule, product):
    """Symmetric cuts can generate identical tuples. Keep multiplicity within each tuple."""
    rxn = rdChemReactions.ReactionFromSmarts(rule)
    tuples = set()
    for variant in rxn.RunReactants((engine.parse(product),)):
        for mol in variant:
            Chem.SanitizeMol(mol)
        tuples.add(tuple(Chem.MolToSmiles(mol) for mol in variant))
    if len(tuples) != 1:
        raise ValueError("ambiguous_or_missing_cut")
    return tuples.pop()


def build_steps():
    targets = engine.catalog()["targets"]
    known = {m["smiles"]: m["inchiKey"] for t in targets
             for route in t["routes"] for m in route["precursors"]}
    extra = []
    edges = {}
    for target in targets:
        acid = target["routes"][0]["precursors"][0]["inchiKey"]
        for route in target["routes"]:
            template, name, rule = RULES[route["id"]]
            product = route["precursors"][0]
            inputs = []
            for code in disconnect(rule, product["smiles"]):
                if code not in known:
                    item = dict(name=EXTRA_NAMES[code], **engine.describe(engine.parse(code)))
                    known[code] = item["inchiKey"]
                    extra.append(item)
                inputs.append(known[code])
            if route["id"] != "A" and inputs[0] != acid:
                raise ValueError("wrong_acid_parent")
            if route["id"] == "C" and inputs != [acid, acid]:
                raise ValueError("expected_symmetric_cut")
            key = product["inchiKey"]
            edge = dict(product=key, inputs=inputs, name=name, template=template)
            if edges.setdefault(key, edge) != edge:
                raise ValueError("ambiguous_parent")
    return {"version": "tsi.steps/1", "rdkitVersion": rdBase.rdkitVersion,
            "molecules": extra, "steps": list(edges.values())}


if __name__ == "__main__":
    sys.stdout.buffer.write((json.dumps(build_steps(), ensure_ascii=False, allow_nan=False, indent=2)
                             + "\n").encode("utf-8"))
