# SPDX-License-Identifier: Apache-2.0
"""Offline structure lookup and a small, fixed ester disconnection exercise."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from xml.etree import ElementTree as ET

from rdkit import Chem, DataStructs, rdBase
from rdkit.Chem import Descriptors, rdChemReactions, rdFingerprintGenerator, rdMolDescriptors
from rdkit.Chem.Draw import rdMolDraw2D

TARGETS = (
    ("BA", "乙酸苄酯", "CC(=O)OCc1ccccc1"),
    ("EB", "苯甲酸乙酯", "CCOC(=O)c1ccccc1"),
    ("MS", "水杨酸甲酯", "COC(=O)c1ccccc1O"),
    ("PA", "乙酸苯乙酯", "CC(=O)OCCc1ccccc1"),
)
NAMES = {
    "CC(=O)O": "乙酸", "O=C(O)c1ccccc1": "苯甲酸", "O=C(O)c1ccccc1O": "水杨酸",
    "OCc1ccccc1": "苄醇", "CCO": "乙醇", "CO": "甲醇", "OCCc1ccccc1": "苯乙醇",
    "COC(C)=O": "乙酸甲酯", "COC(=O)c1ccccc1": "苯甲酸甲酯", "CCOC(=O)c1ccccc1O": "水杨酸乙酯",
    "CC(=O)OC(C)=O": "乙酸酐", "O=C(OC(=O)c1ccccc1)c1ccccc1": "苯甲酸酐",
    "O=C(OC(=O)c1ccccc1O)c1ccccc1O": "水杨酸酐",
}
# Official 2.10.0 CLI (jar-with-dependencies), installed separately.
# https://github.com/dan2097/opsin/releases/tag/opsin-2.10.0
OPSIN_BYTES = 14691652
OPSIN_SHA256 = "300f6635384eb0971c5c9814cadd8de7f68c12d8e646650e1253a4056d8caf45"
MORGAN = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048, includeChirality=True)
ESTER = "[C:1](=[O:2])[O:3][C:4]"


class InputError(ValueError):
    """Only a fixed reason code is exposed on a failed lookup."""


def parse(text):
    if (not isinstance(text, str) or not text or len(text) > 512 or not text.isascii()
            or not text.isprintable() or any(c.isspace() for c in text)):
        raise InputError("invalid_smiles")
    params = Chem.SmilesParserParams()
    params.allowCXSMILES = False
    params.parseName = False
    mol = Chem.MolFromSmiles(text, params)
    if mol is None or not mol.GetNumAtoms():
        raise InputError("invalid_smiles")
    if ("." in text or mol.GetNumAtoms() > 128 or len(Chem.GetMolFrags(mol)) != 1
            or any(not atom.GetAtomicNum() or atom.HasProp("molAtomMapNumber") for atom in mol.GetAtoms())
            or any(bond.HasQuery() for bond in mol.GetBonds())):
        raise InputError("unsupported_structure")
    return mol


def svg(mol):
    """Only paths and presentation attributes survive; never echo user text."""
    drawing = rdMolDraw2D.MolDraw2DSVG(300, 168)
    options = drawing.drawOptions()
    options.clearBackground = False
    options.bondLineWidth = 2.4
    options.padding = 0.055
    options.updateAtomPalette({6: (0.10, 0.17, 0.22), 8: (0.85, 0.22, 0.16)})
    rdMolDraw2D.PrepareAndDrawMolecule(drawing, mol)
    drawing.FinishDrawing()
    raw = ET.fromstring(drawing.GetDrawingText())
    clean = ET.Element("svg", xmlns="http://www.w3.org/2000/svg", viewBox=raw.attrib["viewBox"],
                       width="100%", height="100%")
    allowed = {"fill", "fill-rule", "stroke", "stroke-width", "stroke-linecap",
               "stroke-linejoin", "stroke-dasharray", "stroke-opacity", "fill-opacity"}
    for node in raw:
        if node.tag.rsplit("}", 1)[-1] != "path":
            raise InputError("unsupported_depiction")
        path = ET.SubElement(clean, "path", d=node.attrib["d"])
        styles = dict(pair.split(":", 1) for pair in node.get("style", "").split(";") if ":" in pair)
        path.attrib.update((k, v) for k, v in {**node.attrib, **styles}.items() if k in allowed)
    return ET.tostring(clean, encoding="unicode")


def describe(mol):
    code = Chem.MolToSmiles(mol, canonical=True, isomericSmiles=True)
    key = Chem.MolToInchiKey(mol)
    if not key:
        raise InputError("unsupported_structure")
    return {"smiles": code, "formula": rdMolDescriptors.CalcMolFormula(mol),
            "mw": round(Descriptors.MolWt(mol), 3), "inchiKey": key, "svg": svg(mol)}


def similarity(mol):
    query = MORGAN.GetFingerprint(mol)
    return {key: round(DataStructs.TanimotoSimilarity(query, MORGAN.GetFingerprint(parse(s))), 5)
            for key, _, s in TARGETS}


def disconnection(template, *mols):
    reaction = rdChemReactions.ReactionFromSmarts(template)
    variants = reaction.RunReactants(mols, maxProducts=2)
    if len(variants) != 1 or len(variants[0]) != 2:
        raise ValueError("unexpected_template_result")
    for m in variants[0]:
        Chem.SanitizeMol(m)
    return variants[0]


def routes(mol):
    # Fixed demonstration library only. These are structural hypotheses.
    # A derives the acid fragment. B selects another alkyl ester. C uses
    # the acid fragment as a second copy to build the symmetric anhydride.
    a = disconnection(ESTER + ">>[C:1](=[O:2])O.[OH:3][C:4]", mol)
    other = "CC" if Chem.MolToSmiles(a[1]) == "CO" else "C"
    b = disconnection(ESTER + ">>[C:1](=[O:2])O" + other + ".[OH:3][C:4]", mol)
    c = disconnection(ESTER + ".[C:5](=[O:6])[OH:7]>>[C:1](=[O:2])[O:7][C:5](=[O:6]).[OH:3][C:4]",
                      mol, a[0])
    result = []
    for key, name, products in (("A", "直接酯化", a), ("B", "酯交换", b), ("C", "酸酐酰化", c)):
        pair = []
        for p in products:
            canonical = Chem.MolToSmiles(p)
            pair.append(dict(name=NAMES[canonical], **describe(parse(canonical))))
        result.append(dict(id=key, name=name, precursors=pair))
    return result


def catalog():
    targets = []
    for key, name, smiles in TARGETS:
        mol = parse(smiles)
        targets.append(dict(id=key, name=name, **describe(mol),
                            similarities=similarity(mol), routes=routes(mol)))
    return {"version": "tsi.molecules/1", "rdkitVersion": rdBase.rdkitVersion, "targets": targets}


def opsin(text):
    if not isinstance(text, str) or not text.strip() or len(text) > 160 or not text.isprintable():
        raise InputError("invalid_name")
    jar = Path(os.environ.get("TSI_OPSIN_JAR", ""))
    if not jar.is_absolute() or not jar.is_file():
        raise InputError("opsin_unavailable")
    if jar.stat().st_size != OPSIN_BYTES or hashlib.sha256(jar.read_bytes()).hexdigest() != OPSIN_SHA256:
        raise InputError("opsin_unverified")
    home = os.environ.get("JAVA_HOME")
    binary = "java.exe" if os.name == "nt" else "java"
    java = shutil.which(binary, path=str(Path(home) / "bin")) if home else shutil.which(binary)
    if not java:
        raise InputError("java_unavailable")
    env = {k: v for k, v in os.environ.items()
           if k not in ("_JAVA_OPTIONS", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS")}
    try:
        run = subprocess.run([java, "-Xmx256m", "-Dfile.encoding=UTF-8", "-jar", str(jar), "-osmi"],
                             input=(text + "\n").encode(), capture_output=True, timeout=12, env=env)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise InputError("opsin_unavailable") from exc
    if run.returncode:
        raise InputError("opsin_unavailable")
    smiles = run.stdout.decode("utf-8").strip()
    if not smiles or "\n" in smiles:
        raise InputError("unresolved_name")
    return smiles


def match(payload):
    if type(payload) is not dict or set(payload) not in ({"smiles"}, {"name"}):
        raise InputError("invalid_request")
    by_name = "name" in payload
    mol = parse(opsin(payload["name"]) if by_name else payload["smiles"])
    query = describe(mol)
    exact = next((key for key, _, s in TARGETS
                  if Chem.MolToSmiles(parse(s)) == query["smiles"]), None)
    return {"query": query, "exactId": exact, "similarities": similarity(mol),
            "rdkitVersion": rdBase.rdkitVersion, "source": "opsin" if by_name else "smiles"}


def single_field(pairs):
    if len(pairs) != 1:
        raise InputError("invalid_request")
    return dict(pairs)


def main(args):
    with rdBase.BlockLogs():
        if args == ["catalog"]:
            return catalog()
        if args == ["match"]:
            data = sys.stdin.buffer.read(2049)
            if len(data) > 2048:
                raise InputError("invalid_request")
            return match(json.loads(data.decode("utf-8"), object_pairs_hook=single_field))
        if len(args) == 3 and args[0] == "match" and args[1] in ("--smiles", "--name"):
            return match({args[1][2:]: args[2]})
        raise InputError("invalid_request")


if __name__ == "__main__":
    try:
        response = main(sys.argv[1:])
    except InputError as exc:
        print(json.dumps({"error": str(exc)}))
        sys.exit(2)
    except (ValueError, RuntimeError, OSError, OverflowError, RecursionError):
        print(json.dumps({"error": "invalid_request"}))
        sys.exit(2)
    sys.stdout.buffer.write((json.dumps(response, ensure_ascii=False, allow_nan=False, indent=2)
                             + "\n").encode("utf-8"))
