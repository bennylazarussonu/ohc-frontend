"""Controlled normal-range readings for configured education workspaces."""

import random


WORDING_DRAFTS = {
    "presentation": [
        "Comfortable at rest.", "Appears comfortable during the assessment.", "Alert and at ease at the time of examination.",
        "No visible distress observed during the examination.", "Cooperative and comfortable throughout the assessment.",
        "Well appearing and comfortable at the time of review.", "Calm, cooperative and not in apparent distress.",
        "Comfortably seated and responsive during assessment.", "No acute discomfort apparent at the time of examination.", "Maintains a comfortable appearance during review.",
    ],
    "general_examination": [
        "Conscious, alert and oriented. Comfortable at rest.", "Alert, responsive and oriented during examination.",
        "Conscious and cooperative; no acute distress apparent.", "Alert and appropriately responsive throughout the assessment.",
        "Well oriented and comfortable during general examination.", "Conscious, cooperative and clinically comfortable at rest.",
        "Responsive and oriented, with no immediate discomfort observed.", "Alert and communicative during the examination.",
        "General appearance is comfortable and the individual is oriented.", "Conscious, alert and at ease during review.",
    ],
    "physical_examination": [
        "No abnormality detected on the physical examination performed.", "Physical examination completed without abnormal finding recorded.",
        "No clinically significant physical finding noted on this examination.", "Examination completed; no abnormal physical sign documented.",
        "No relevant abnormality observed on the physical assessment performed.", "Physical examination findings are within the reviewed draft parameters.",
        "No abnormal physical feature recorded during this assessment.", "No significant physical finding noted on examination.",
        "Physical assessment completed without a documented abnormality.", "No abnormality recorded in the physical examination section.",
    ],
    "central_nervous_system": [
        "No abnormality detected on the neurological examination performed.", "No neurological abnormality recorded on the examination performed.",
        "Central nervous system examination completed without abnormal finding noted.", "No focal neurological finding documented during this assessment.",
        "Neurological review completed; no abnormality recorded.", "No clinically significant neurological finding noted in this draft.",
        "Central nervous system findings are unremarkable on this reviewed entry.", "No abnormal neurological sign documented during examination.",
        "Neurological assessment completed without a recorded abnormality.", "No relevant central nervous system finding noted.",
    ],
    "cardiovascular_system": [
        "No abnormality detected on the cardiovascular examination performed.", "Cardiovascular examination completed without abnormal finding recorded.",
        "No cardiovascular abnormality documented on this assessment.", "No clinically significant cardiovascular finding noted in this draft.",
        "Cardiovascular review completed; no abnormal sign recorded.", "No relevant cardiovascular finding documented during examination.",
        "Cardiovascular system assessment is unremarkable on this reviewed entry.", "No abnormal cardiovascular sign noted during assessment.",
        "No adverse cardiovascular finding recorded in this section.", "Cardiovascular examination completed without a documented abnormality.",
    ],
    "respiratory_system": [
        "No abnormality detected on the respiratory examination performed.", "Respiratory examination completed without abnormal finding recorded.",
        "No respiratory abnormality documented on this assessment.", "No clinically significant respiratory finding noted in this draft.",
        "Respiratory review completed; no abnormal sign recorded.", "No relevant respiratory finding documented during examination.",
        "Respiratory system assessment is unremarkable on this reviewed entry.", "No abnormal respiratory sign noted during assessment.",
        "No adverse respiratory finding recorded in this section.", "Respiratory examination completed without a documented abnormality.",
    ],
    "gastrointestinal_system": [
        "No abnormality detected on the gastrointestinal examination performed.", "Gastrointestinal examination completed without abnormal finding recorded.",
        "No gastrointestinal abnormality documented on this assessment.", "No clinically significant gastrointestinal finding noted in this draft.",
        "Gastrointestinal review completed; no abnormal sign recorded.", "No relevant gastrointestinal finding documented during examination.",
        "Gastrointestinal assessment is unremarkable on this reviewed entry.", "No abnormal gastrointestinal sign noted during assessment.",
        "No adverse gastrointestinal finding recorded in this section.", "Gastrointestinal examination completed without a documented abnormality.",
    ],
    "genitourinary_system": [
        "No abnormality detected on the genitourinary examination performed.", "Genitourinary examination completed without abnormal finding recorded.",
        "No genitourinary abnormality documented on this assessment.", "No clinically significant genitourinary finding noted in this draft.",
        "Genitourinary review completed; no abnormal sign recorded.", "No relevant genitourinary finding documented during examination.",
        "Genitourinary assessment is unremarkable on this reviewed entry.", "No abnormal genitourinary sign noted during assessment.",
        "No adverse genitourinary finding recorded in this section.", "Genitourinary examination completed without a documented abnormality.",
    ],
    "musculoskeletal_system": [
        "No abnormality detected on the musculoskeletal examination performed.", "Musculoskeletal examination completed without abnormal finding recorded.",
        "No musculoskeletal abnormality documented on this assessment.", "No clinically significant musculoskeletal finding noted in this draft.",
        "Musculoskeletal review completed; no abnormal sign recorded.", "No relevant musculoskeletal finding documented during examination.",
        "Musculoskeletal assessment is unremarkable on this reviewed entry.", "No abnormal musculoskeletal sign noted during assessment.",
        "No adverse musculoskeletal finding recorded in this section.", "Musculoskeletal examination completed without a documented abnormality.",
    ],
}


def wording_draft(rng, db=None, organisation_id=None):
    draft = {field: rng.choice(options) for field, options in WORDING_DRAFTS.items()}
    if db is not None:
        settings = db.organisation_wording_settings.find_one({'_id': organisation_id})
        overrides = (settings or {}).get('overrides', {})
        draft.update({field: overrides['preemployment.normal.' + field] for field in draft if 'preemployment.normal.' + field in overrides})
        if 'examination.general' in overrides:
            draft['general_examination'] = overrides['examination.general']
    return draft


def setup_for(db, organisation_id, worker_id, session=None):
    return db.classroom_setups.find_one({
        "organisation_id": organisation_id,
        "enabled": True,
        "$or": [{"worker_ids": worker_id}, {"all_workers": True}],
    }, session=session)


def prefill(db, organisation_id, worker):
    setup = setup_for(db, organisation_id, worker["_id"])
    if not setup:
        return None
    # A newly opened assessment receives a fresh sample; the UI retains its mounted draft.
    rng = random.SystemRandom()
    height = rng.randint(165, 180)
    draft = wording_draft(rng, db, organisation_id)
    findings = {
        "general_condition": draft["general_examination"],
        "pulse": rng.randint(60, 100), "systolic": rng.randint(100, 119),
        "diastolic": rng.randint(60, 79), "spo2": rng.randint(95, 100),
        "height": height, "weight": round(rng.uniform(20, 24) * (height / 100) ** 2, 1),
        "blood": worker.get("blood"), "vertigo_test_passed": "Passed",
        "remarks": "",
    }
    vision = {
        "far_left_wo": "6/6", "far_right_wo": "6/6", "near_left_wo": "N6", "near_right_wo": "N6",
        "far_left_w": "", "far_right_w": "", "near_left_w": "", "near_right_w": "",
        "color_perception": "Normal", "without_glasses_diagnosis": "", "with_glasses_diagnosis": "",
    }
    return {"findings": findings, "vision": vision}


def preemployment_prefill(db, organisation_id, worker):
    """Return a fresh, editable examination draft for a configured workspace."""
    setup = setup_for(db, organisation_id, worker["_id"])
    if not setup:
        return None
    rng = random.SystemRandom()
    height = rng.randint(165, 180)
    return {
        "vitals": {
            "temperature": round(rng.uniform(97.7, 99.1), 1),
            "height": height,
            "weight": round(rng.uniform(20, 24) * (height / 100) ** 2, 1),
            "pulse": rng.randint(60, 100),
            "systolic": rng.randint(100, 119),
            "diastolic": rng.randint(60, 79),
            "respiratory_rate": rng.randint(12, 20),
            "spo2": rng.randint(95, 100),
            "chest_inspiration": round(rng.uniform(94, 102), 1),
            "chest_expiration": round(rng.uniform(88, 93), 1),
        },
        "vision": {
            "far_left_wo": "6/6", "far_right_wo": "6/6",
            "near_left_wo": "N6", "near_right_wo": "N6",
            "far_left_w": "", "far_right_w": "", "near_left_w": "", "near_right_w": "",
            "color_perception": "Normal", "without_glasses_diagnosis": "", "with_glasses_diagnosis": "",
        },
        "findings": wording_draft(rng, db, organisation_id),
    }


def fcacc_prefill(db, organisation_id, worker):
    """Return FCACC findings using the same controlled normal-range rule."""
    sample = prefill(db, organisation_id, worker)
    if sample is None:
        return None
    values = sample["findings"]
    return {
        "general_examination": values["general_condition"],
        "pulse": values["pulse"], "systolic": values["systolic"],
        "diastolic": values["diastolic"], "spo2": values["spo2"],
        "height": values["height"], "weight": values["weight"],
        "vertigo_test_passed": "Passed", "vision": sample["vision"],
    }


def opd_prefill(db, organisation_id, worker):
    sample = prefill(db, organisation_id, worker)
    if sample is None:
        return None
    values = sample["findings"]
    return {
        "weight": values["weight"], "height": values["height"],
        "temperature": random.SystemRandom().randint(365, 373) / 10,
        "heart_rate": values["pulse"], "blood_pressure": f"{values['systolic']}/{values['diastolic']}",
        "spo2": values["spo2"],
    }
