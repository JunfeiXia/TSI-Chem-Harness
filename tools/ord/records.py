# SPDX-License-Identifier: Apache-2.0
"""Normalize the fields used in a record audit, keeping source coordinates."""
from collections import Counter
from hashlib import sha256
import json
import math

from google.protobuf.json_format import MessageToDict
from google.protobuf.message import DecodeError
from ord_schema.proto import reaction_pb2 as pb


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False,
                       separators=(",", ":")) + "\n").encode("utf-8")


def message(value):
    return MessageToDict(value, preserving_proto_field_name=True)


def label(obj, field):
    enum = obj.DESCRIPTOR.fields_by_name[field].enum_type
    n = getattr(obj, field)
    return enum.values_by_number[n].name if n in enum.values_by_number else f"UNKNOWN_{n}"


def identity(compound, flags):
    identifiers = [message(item) for item in compound.identifiers]
    if not any(item.value.strip() for item in compound.identifiers):
        flags.add("identity_missing")
    return {"role": label(compound, "reaction_role"), "identifiers": identifiers}


def material(component, group, index, flags):
    item = identity(component, flags)
    amount = component.amount
    kind = amount.WhichOneof("kind")
    if kind not in {"mass", "volume", "moles"}:
        flags.add("amount_missing")
    else:
        quantity = getattr(amount, kind)
        if not quantity.HasField("value"):
            flags.add("amount_missing")
        elif not math.isfinite(quantity.value) or quantity.value < 0:
            flags.add("amount_invalid")
        elif quantity.value == 0:
            flags.add("amount_zero_" + kind)
        if not quantity.units:
            flags.add("amount_unit_missing")
    return dict(item, input=group, component_index=index, amount=message(amount))


def measurement(item, analyses, index):
    kind = label(item, "type")
    flags = set()
    key = item.analysis_key
    # Map access by [] would create an empty analysis for an unresolved reference.
    analysis = analyses.get(key) if key else None
    method = label(analysis, "type") if analysis is not None else None
    if key and analysis is None:
        flags.add("analysis_unresolved")
    has_method = bool(method and not method.startswith(("UNSPECIFIED", "UNKNOWN_"))
                      and (method != "CUSTOM" or analysis.details.strip()))
    isolated = (analysis.is_of_isolated_species if analysis is not None and
                analysis.HasField("is_of_isolated_species") else None)
    value_kind = item.WhichOneof("value")
    if kind in {"YIELD", "PURITY", "AREA"} and not has_method:
        flags.add(kind.lower() + "_method_missing")
    if kind == "YIELD" and isolated is None:
        flags.add("yield_isolation_unknown")
    if value_kind == "percentage" and item.percentage.HasField("value"):
        value = item.percentage.value
        if not math.isfinite(value) or not (0 <= value <= 100):
            flags.add("percentage_out_of_range")
        elif kind == "YIELD" and value == 0:
            flags.add("yield_zero")
    elif value_kind in {None, "percentage"}:
        flags.add("measurement_value_missing")
    elif kind == "YIELD":
        flags.add("yield_not_percentage")
    # Preserve details, qualifiers, precision and the original value variant.
    return {"measurement_index": index, "kind": kind, "raw": message(item),
            "method": method if has_method else None, "isolated_species": isolated,
            "issues": sorted(flags)}


def normalize(number, outer_id, payload):
    row = {"row": number, "reaction_id": outer_id, "status": "REJECTED",
           "payload_sha256": sha256(payload).hexdigest() if payload else None}
    try:
        reaction = pb.Reaction.FromString(payload) if payload else None
    except DecodeError:
        reaction = None
    if reaction is None:
        return dict(row, issues=["invalid_payload"])
    if not outer_id or not outer_id.strip() or not reaction.reaction_id:
        return dict(row, issues=["id_missing"])
    if outer_id != reaction.reaction_id:
        return dict(row, issues=["id_mismatch"])

    flags, materials, outcomes, reactants = set(), [], [], []
    for name in sorted(reaction.inputs):
        for i, component in enumerate(reaction.inputs[name].components):
            materials.append(material(component, name, i, flags))
            if component.reaction_role == pb.ReactionRole.REACTANT:
                ids = [x.value for x in component.identifiers
                       if x.type == pb.CompoundIdentifier.SMILES and x.value.strip()]
                reactants.append(ids[0] if len(ids) == 1 else None)
    if not materials:
        flags.add("inputs_missing")
    if reactants and all(reactants):
        # An exact multiset of ordinary strings, not a chemical equivalence test.
        row["reactants_key"] = sha256(json_bytes(sorted(reactants))).hexdigest()
    else:
        flags.add("reactants_key_unavailable")

    for i, outcome in enumerate(reaction.outcomes):
        products = []
        if not outcome.products:
            flags.add("products_missing")
        for j, product in enumerate(outcome.products):
            data = identity(product, flags)
            values = [measurement(m, outcome.analyses, k)
                      for k, m in enumerate(product.measurements)]
            for item in values:
                flags.update(item["issues"])
            if not values:
                flags.add("measurements_missing")
            yields = sum(m["kind"] == "YIELD" for m in values)
            if yields > 1:
                flags.add("multiple_yields")
            if not yields and product.is_desired_product:
                flags.add("yield_missing")
            desired = (product.is_desired_product if product.HasField("is_desired_product")
                       else None)
            products.append(dict(data, product_index=j, desired=desired, measurements=values))
        methods = {k: {"type": label(a, "type"), "details": a.details}
                   for k, a in outcome.analyses.items()}
        outcomes.append({"outcome_index": i, "analyses": methods, "products": products})
    if not outcomes:
        flags.add("outcomes_missing")
    return dict(row, status="NORMALIZED", inputs=materials, outcomes=outcomes,
                issues=sorted(flags), publication_url=reaction.provenance.publication_url)


def mark_duplicates(rows):
    result = {}
    for field, code in [("reaction_id", "duplicate_id"), ("payload_sha256", "duplicate_payload"),
                        ("reactants_key", "repeated_reactants")]:
        counts = Counter(row[field] for row in rows if row.get(field))
        repeated = {key for key, size in counts.items() if size > 1}
        for row in rows:
            if row.get(field) in repeated:
                row["issues"] = sorted(set(row["issues"]) | {code})
        result[field] = {"distinct": len(counts), "repeated_groups": len(repeated),
                         "rows_in_groups": sum(counts[key] for key in repeated)}
    return result
