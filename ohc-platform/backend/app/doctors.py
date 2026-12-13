"""Doctor identity and login provisioning; clinical references never depend on names."""

import re
import secrets
import unicodedata
from datetime import datetime, timezone

from bson import ObjectId
from fastapi import HTTPException
from pymongo import ReturnDocument

from .documents import DoctorDocument, MembershipDocument, persisted


def public(doctor):
    return {
        "id": str(doctor["_id"]),
        "user_id": str(doctor["user_id"]),
        "version": doctor.get("version", 1),
        **{key: doctor[key] for key in ["number", "name", "qualification", "designation", "regn_no"]},
        "available": doctor.get("available", True),
        "created_at": doctor["created_at"].isoformat(),
        "updated_at": doctor["updated_at"].isoformat(),
    }


def registration_key(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def username_base(name):
    name = re.sub(r"^(?:dr\.?|doctor)\s+", "", name.strip(), flags=re.I)
    word = name.split()[0]
    word = unicodedata.normalize("NFKD", word).encode("ascii", "ignore").decode().lower()
    word = re.sub(r"[^a-z0-9]", "", word)[:48]
    return word if len(word) >= 3 else (word + ".doctor" if word else "doctor")


class Doctors:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def save_own_admin(self, principal, data, request_id):
        """Clinical credentials for the existing admin login; no account provisioning."""
        def action(session):
            org = self.service.admin_lock(principal, session)
            actor, timestamp = principal['user']['_id'], datetime.now(timezone.utc)
            query = {'organisation_id': org, 'user_id': actor}
            record = self.db.doctors.find_one(query, session=session)
            if (record.get('version', 1) if record else 0) != data.version:
                raise HTTPException(409, 'Your clinical profile changed. Reopen it before saving.')
            fields = data.model_dump(exclude={'version'})
            key = registration_key(fields['regn_no'])
            duplicate = self.db.doctors.find_one({'organisation_id': org, 'registration_key': key}, session=session)
            if duplicate and (not record or duplicate['_id'] != record['_id']):
                raise HTTPException(409, 'This registration number belongs to another doctor profile. Ask the Administrator to review the existing profile.')
            if record:
                record.update(fields, registration_key=key, version=record.get('version', 1) + 1,
                              updated_at=timestamp, updated_by=actor)
                self.db.doctors.replace_one({'_id': record['_id'], **query}, record, session=session)
            else:
                sequence = self.db.counters.find_one_and_update(
                    {'_id': f'doctor:{org}'},
                    {'$inc': {'value': 1}, '$setOnInsert': {'schema_version': 1, 'created_at': timestamp, 'created_by': actor},
                     '$set': {'updated_at': timestamp, 'updated_by': actor}},
                    upsert=True, return_document=ReturnDocument.AFTER, session=session)
                record = persisted(DoctorDocument, **query, number=sequence['value'], **fields,
                                   registration_key=key, created_at=timestamp, updated_at=timestamp,
                                   created_by=actor, updated_by=actor)
                self.db.doctors.insert_one(record, session=session)
            self.service.audit(session, 'doctor.self_profile_saved', actor, org, record['_id'], request_id,
                               metadata={'version': record['version'], 'user_id': str(actor)})
            return self.get(principal, own=True, session=session)
        return self.service.transact(action, duplicate_detail='This clinical profile or registration already exists. Reload and review it.')

    def create(self, principal, data, request_id, organisation_id=None):
        password = secrets.token_urlsafe(24)
        actor = principal["user"]["_id"]
        user = self.service.new_user("pending", data.name, password, "organisation", True, actor)
        key = registration_key(data.regn_no)
        if not key:
            raise HTTPException(422, "Registration No cannot be blank")

        def action(session):
            org_id = self.service.admin_lock(principal, session, organisation_id)
            if self.db.doctors.find_one(
                {"organisation_id": org_id, "registration_key": key}, session=session
            ):
                raise HTTPException(409, "Doctor with this registration already exists")
            base = username_base(data.name)
            username, suffix = base, 0
            while self.db.users.find_one({"username": username}, {"_id": 1}, session=session):
                suffix += 1
                username = base + str(suffix) if suffix <= 100 else base[:40] + str(ObjectId())
            user["username"] = username
            self.db.users.insert_one(user, session=session)
            timestamp = datetime.now(timezone.utc)
            meta = {
                "created_at": timestamp,
                "updated_at": timestamp,
                "created_by": actor,
                "updated_by": actor,
            }
            self.db.memberships.insert_one(
                persisted(
                    MembershipDocument, user_id=user["_id"], organisation_id=org_id, role="DOCTOR", **meta
                ),
                session=session,
            )
            sequence = self.db.counters.find_one_and_update(
                {"_id": f"doctor:{org_id}"},
                {
                    "$inc": {"value": 1},
                    "$setOnInsert": {"schema_version": 1, "created_at": timestamp, "created_by": actor},
                    "$set": {"updated_at": timestamp, "updated_by": actor},
                },
                upsert=True,
                return_document=ReturnDocument.AFTER,
                session=session,
            )
            doctor = persisted(
                DoctorDocument,
                organisation_id=org_id,
                user_id=user["_id"],
                number=sequence["value"],
                registration_key=key,
                **data.model_dump(),
                **meta,
            )
            self.db.doctors.insert_one(doctor, session=session)
            self.service.audit(
                session,
                "user.created",
                actor,
                org_id,
                user["_id"],
                request_id,
                metadata={"role": "DOCTOR", "doctor_id": str(doctor["_id"])},
                scope=principal["audience"],
            )
            self.service.audit(
                session,
                "doctor.created",
                actor,
                org_id,
                doctor["_id"],
                request_id,
                metadata={"user_id": str(user["_id"]), "number": doctor["number"], **data.model_dump()},
                scope=principal["audience"],
            )
            return {"doctor": public(doctor), "credentials": {"username": username, "password": password}}

        # Different organisations can concurrently choose the same globally unique username.
        # Retry the whole transaction to choose the next suffix without orphaning a record.
        conflict = "Doctor creation conflicted. Please try again."
        for attempt in range(3):
            try:
                return self.service.transact(action, duplicate_detail=conflict)
            except HTTPException as error:
                if error.status_code != 409 or error.detail != conflict or attempt == 2:
                    raise

    def pipeline(self, principal, available_only=False, extra=None):
        org_id = principal["membership"]["organisation_id"]
        pipeline = [
            {"$match": {"organisation_id": org_id, **(extra or {})}},
            {
                "$lookup": {
                    "from": "users",
                    "localField": "user_id",
                    "foreignField": "_id",
                    "as": "account",
                    "pipeline": [{"$project": {"active": 1, "kind": 1}}],
                }
            },
            {
                "$lookup": {
                    "from": "memberships",
                    "localField": "user_id",
                    "foreignField": "user_id",
                    "as": "membership",
                    "pipeline": [
                        {"$match": {"organisation_id": org_id}},
                        {"$project": {"active": 1, "role": 1, "organisation_id": 1}},
                    ],
                }
            },
            {
                "$set": {
                    "available": {
                        "$and": [
                            {"$eq": [{"$arrayElemAt": ["$account.active", 0]}, True]},
                            {"$eq": [{"$arrayElemAt": ["$account.kind", 0]}, "organisation"]},
                            {"$eq": [{"$arrayElemAt": ["$membership.active", 0]}, True]},
                            {"$in": [{"$arrayElemAt": ["$membership.role", 0]}, ["DOCTOR", "ADMIN"]]},
                            {"$eq": [{"$arrayElemAt": ["$membership.organisation_id", 0]}, org_id]},
                        ]
                    }
                }
            },
            {"$unset": ["account", "membership", "registration_key"]},
        ]
        if available_only or principal["membership"]["role"] != "ADMIN":
            pipeline.append({"$match": {"available": True}})
        return pipeline

    def list(self, principal, page, page_size, available_only=False):
        rows = list(
            self.db.doctors.aggregate(
                [
                    *self.pipeline(principal, available_only),
                    {"$sort": {"name": 1, "_id": 1}},
                    {
                        "$facet": {
                            "items": [{"$skip": (page - 1) * page_size}, {"$limit": page_size}],
                            "count": [{"$count": "total"}],
                        }
                    },
                ]
            )
        )[0]
        return {
            "items": [public(row) for row in rows["items"]],
            "total": rows["count"][0]["total"] if rows["count"] else 0,
        }

    def get(self, principal, target=None, own=False, session=None):
        if own:
            if principal["membership"]["role"] not in ("DOCTOR", "ADMIN"):
                raise HTTPException(404, "Linked doctor record not found")
            extra = {"user_id": principal["user"]["_id"]}
        else:
            if not ObjectId.is_valid(target):
                raise HTTPException(404, "Doctor not found")
            extra = {"_id": ObjectId(target)}
        rows = list(self.db.doctors.aggregate(self.pipeline(principal, own, extra), session=session))
        if not rows:
            raise HTTPException(404, "Linked doctor record not found" if own else "Doctor not found")
        return public(rows[0])
