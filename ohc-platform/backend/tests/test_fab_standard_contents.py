from types import SimpleNamespace

import pytest
from bson import ObjectId
from fastapi import HTTPException

from app.fab_box_templates import FABBoxTemplates, normalise
from app.fab_standard_contents import COMPANY_ID, CONTENTS
from app.medicines import Medicines


def fixture(rows=None, company=COMPANY_ID):
    principal = {"membership": {"organisation_id": ObjectId(company)}}
    if rows is None:
        unique = {normalise(name): (name, category) for name, category, _ in CONTENTS}
        rows = [
            {"_id": ObjectId(), "drug_name_and_dose": name, "category": category, "version": 3}
            for name, category in unique.values()
        ]

    def find(query):
        assert query == {"organisation_id": principal["membership"]["organisation_id"], "archived_at": None}
        return rows

    # No write interfaces exist: a suggestion must be a read-only operation.
    db = SimpleNamespace(medicines=SimpleNamespace(find=find))
    service = SimpleNamespace(db=db, medicines=SimpleNamespace(query=Medicines.query))
    return FABBoxTemplates(service), principal, rows


def test_approved_contents_preserve_all_quantities_without_fabricated_stock():
    templates, principal, _ = fixture()
    result = templates.suggestion(principal)
    assert result["kind"] == "company_standard"
    assert result["standard_rows"] == 34
    assert result["unmatched"] == []
    assert len(result["items"]) == 33
    by_name = {line["medicine_name"]: line for line in result["items"]}
    assert by_name["CREPE_BANDAGE_ROLL_4INCH"]["required_quantity"] == 2
    assert by_name["TAB.PARACETAMOL_650MG"]["required_quantity"] == 20
    assert by_name["TAB.GELUCIL_MPS/ DIGENE_ANTACID (CHEWABLE TABS)"]["required_quantity"] == 9
    assert sum(line["required_quantity"] for line in result["items"]) == sum(row[2] for row in CONTENTS)
    assert result["items"][0]["medicine_name"] == CONTENTS[0][0]
    for line in result["items"]:
        assert set(line) == {"medicine_id", "medicine_version", "medicine_name", "required_quantity", "category", "unit"}
        assert line["medicine_version"] == 3
        assert line["unit"] == "NO."


def test_missing_strength_is_reported_instead_of_substituted():
    templates, principal, rows = fixture()
    row = next(row for row in rows if row["drug_name_and_dose"] == "TAB.PARACETAMOL_650MG")
    row["drug_name_and_dose"] = "TAB.PARACETAMOL_500MG"
    result = templates.suggestion(principal)
    assert result["unmatched"] == ["TAB.PARACETAMOL_650MG"]
    assert not any("PARACETAMOL" in row["medicine_name"] for row in result["items"])


def test_ambiguous_catalogue_identity_is_not_silently_selected():
    templates, principal, rows = fixture()
    rows.append({**rows[0], "_id": ObjectId()})
    result = templates.suggestion(principal)
    assert result["unmatched"] == [rows[0]["drug_name_and_dose"]]


def test_custodian_cannot_configure_default_contents():
    templates, principal, _ = fixture()
    principal["membership"]["access_profile"] = "fab_custodian"
    with pytest.raises(HTTPException) as error:
        templates.suggestion(principal)
    assert error.value.status_code == 403


def test_other_company_retains_existing_suggestion_path():
    templates, principal, _ = fixture(company="000000000000000000000001")

    class ExistingSuggestionReached(Exception):
        pass

    def distinct(*_):
        raise ExistingSuggestionReached

    templates.db.fab_templates = SimpleNamespace(distinct=distinct)
    with pytest.raises(ExistingSuggestionReached):
        templates.suggestion(principal)


def test_explicit_source_box_retains_existing_copy_path():
    templates, principal, _ = fixture()

    class ExplicitSourceReached(Exception):
        pass

    def zone(*_):
        raise ExplicitSourceReached

    templates.fab.zone = zone
    with pytest.raises(ExplicitSourceReached):
        templates.suggestion(principal, "000000000000000000000001")
