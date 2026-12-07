from datetime import datetime, timedelta, timezone

from bson import ObjectId
from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError, PyMongoError

from .access_control import (
    access_snapshot,
    allowed_for_role,
    effective_permissions,
    is_configured,
    required_permission,
)
from .announcements import Announcements
from .bulist import BUList
from .dispensary import DispensaryToday
from .dispensing import Dispensing
from .doctors import Doctors
from .documents import (
    AuditDocument,
    MembershipDocument,
    OrganisationDocument,
    SessionDocument,
    UserDocument,
    persisted,
    request_context,
)
from .fcacc import FCACC
from .inventory import Inventory
from .malaria import Malaria
from .medicines import Medicines
from .opd import OPD
from .pharmacy import Pharmacy
from .preemployment import PreEmployment
from .prescription_fills import PrescriptionFills
from .renewals import Renewals
from .security import DUMMY_HASH, PERMISSIONS, hash_password, new_token, token_hash, verify_password
from .staff_access import configured_permissions, prepare_changes
from .workers import Workers


def now():
    return datetime.now(timezone.utc)


def oid(value):
    if not ObjectId.is_valid(value):
        raise HTTPException(404, "Record not found")
    return ObjectId(value)


def user_public(user, role=None, procurement_enabled=False, procurement_approver=False):
    return {
        "id": str(user["_id"]),
        "username": user["username"],
        "name": user["name"],
        "active": user["active"],
        "must_change_password": user["must_change_password"],
        "created_at": user["created_at"].isoformat(),
        "role": role,
        "procurement_enabled": role == "ADMIN" or (role == "EMPLOYEE" and bool(procurement_enabled)),
        "procurement_approver": role in ("ADMIN", "EMPLOYEE") and bool(procurement_approver),
    }


def org_public(org):
    return {
        "id": str(org["_id"]),
        "name": org["name"],
        "branding_version": org.get("branding_version", 0),
        "slug": org["slug"],
        "active": org["active"],
        "modules": org["modules"],
        "pharmacy_mode": org.get("pharmacy_mode"),
        "created_at": org["created_at"].isoformat(),
    }


class Service:
    def __init__(self, client, db, settings):
        self.client, self.db, self.settings = client, db, settings
        self.announcements = Announcements(self)
        self.doctors = Doctors(self)
        self.workers = Workers(self)
        self.preemployment = PreEmployment(self)
        self.renewals = Renewals(self)
        self.fcacc = FCACC(self)
        self.malaria = Malaria(self)
        self.opd = OPD(self)
        self.medicines = Medicines(self)
        self.bulist = BUList(self)
        self.inventory = Inventory(self)
        self.dispensing = Dispensing(self)
        self.prescription_fills = PrescriptionFills(self)
        self.pharmacy = Pharmacy(self)
        self.dispensary = DispensaryToday(self)

    def transact(
        self,
        callback,
        duplicate_detail="That username or organisation identifier already exists",
        *,
        read_concern=None,
    ):
        try:
            with self.client.start_session() as session:
                return session.with_transaction(callback, read_concern=read_concern)
        except DuplicateKeyError:
            raise HTTPException(409, duplicate_detail) from None
        except HTTPException:
            raise
        except (PyMongoError, RuntimeError):
            raise HTTPException(503, "The operation could not be saved. Please try again.") from None

    def audit(
        self,
        session,
        action,
        actor=None,
        organisation_id=None,
        target_id=None,
        request_id="cli",
        outcome="success",
        scope="organisation",
        metadata=None,
    ):
        actor_user = self.db.users.find_one({"_id": actor}, session=session) if actor else None
        organisation = (
            self.db.organisations.find_one({"_id": organisation_id}, session=session)
            if organisation_id
            else None
        )
        actor_membership = (
            self.db.memberships.find_one({"user_id": actor}, session=session)
            if actor and scope == "organisation"
            else None
        )
        actor_role = (
            actor_membership["role"]
            if actor_membership
            else ("SUPERADMIN" if actor_user and actor_user["kind"] == "platform" else None)
        )
        target_type = (
            "pharmacy"
            if action.startswith("pharmacy.")
            else "medicine_expiry"
            if action.startswith("medicine_expiry.")
            else "stock_adjustment"
            if action.startswith("stock_adjustment.")
            else "fab"
            if action.startswith("fab.")
            else "stock_verification"
            if action.startswith("stock_verification.")
            else "dispense"
            if action.startswith(("dispense.", "supply."))
            else "procurement"
            if action.startswith("procurement.")
            else "bu_item"
            if action.startswith("bu.")
            else "medicine"
            if action.startswith("medicine.")
            else "opd"
            if action.startswith("opd.")
            else "malaria"
            if action.startswith("malaria.")
            else "fcacc"
            if action.startswith("fcacc.")
            else "renewal"
            if action.startswith("renewal.")
            else "preemployment"
            if action.startswith("preemployment.")
            else "worker"
            if action.startswith("worker.")
            else "doctor"
            if action.startswith("doctor.")
            else "notification"
            if action.startswith("notification.")
            else "organisation"
            if action.startswith("organisation.")
            else "user"
            if action.startswith("user.") or "password" in action
            else "session"
            if action.startswith("auth.")
            else "platform"
        )
        self.db.audit.insert_one(
            persisted(
                AuditDocument,
                **{
                    "timestamp": now(),
                    "action": action,
                    "outcome": outcome,
                    "actor_id": actor,
                    "organisation_id": organisation_id,
                    "target_id": target_id,
                    "request_id": request_id,
                    "scope": scope,
                    "source_app": scope if request_context.get() else "cli",
                    "actor_role": actor_role,
                    "actor_name": actor_user.get("name") if actor_user else None,
                    "actor_username": actor_user.get("username") if actor_user else None,
                    "organisation_name": organisation.get("name") if organisation else None,
                    "target_type": target_type,
                    "request": request_context.get(),
                    "metadata": metadata or {},
                    "module": "pharmacy"
                    if action.startswith("pharmacy.")
                    else "clinical"
                    if action.startswith(
                        ("worker.", "preemployment.", "renewal.", "fcacc.", "malaria.", "opd.")
                    )
                    else "inventory"
                    if action.startswith(
                        (
                            "medicine.",
                            "bu.",
                            "procurement.",
                            "dispense.",
                            "supply.",
                            "stock_verification.",
                            "stock_adjustment.",
                            "medicine_expiry.",
                            "fab.",
                        )
                    )
                    else "administration",
                },
            ),
            session=session,
        )

    def bootstrap(self, username, name, password):
        from .schemas import UserCreate

        data = UserCreate(username=username, name=name, password=password, role="ADMIN")
        user = self.new_user(data.username, data.name, data.password, "platform")

        def action(session):
            if self.db.platform_state.find_one({"_id": "bootstrap"}, session=session):
                raise HTTPException(409, "Platform owner already exists")
            self.db.platform_state.insert_one({"_id": "bootstrap", "created_at": now()}, session=session)
            self.db.users.insert_one(user, session=session)
            self.audit(session, "platform.bootstrapped", actor=user["_id"], scope="platform")
            return user_public(user)

        return self.transact(action)

    @staticmethod
    def new_user(username, name, password, kind, must_change=False, actor=None):
        timestamp = now()
        return persisted(
            UserDocument,
            **{
                "_id": ObjectId(),
                "username": username,
                "name": name,
                "password_hash": hash_password(password),
                "kind": kind,
                "active": True,
                "must_change_password": must_change,
                "created_at": timestamp,
                "updated_at": timestamp,
                "created_by": actor,
                "updated_by": actor,
            },
        )

    def principal(self, audience, token):
        unauthorised = HTTPException(401, "Please sign in again")
        if not token:
            raise unauthorised
        session = self.db.sessions.find_one(
            {"token_hash": token_hash(token), "audience": audience, "expires_at": {"$gt": now()}}
        )
        if not session:
            raise unauthorised
        user = self.db.users.find_one({"_id": session["user_id"], "kind": audience, "active": True})
        if not user:
            raise unauthorised
        result = {"user": user, "audience": audience, "session_id": session["_id"]}
        if audience == "organisation":
            membership = self.db.memberships.find_one({"user_id": user["_id"], "active": True})
            if not membership:
                raise unauthorised
            org = self.db.organisations.find_one({"_id": membership["organisation_id"], "active": True})
            if not org:
                raise unauthorised
            result.update(membership=membership, organisation=org)
        return result

    @staticmethod
    def snapshot(principal):
        membership = principal.get("membership")
        result = {
            "user": user_public(
                principal["user"],
                membership["role"] if membership else "SUPERADMIN",
                membership.get("procurement_enabled", False) if membership else False,
                membership.get("procurement_approver", False) if membership else False,
            ),
            "membership": {"role": membership["role"], "organisation_id": str(membership["organisation_id"])}
            if membership
            else None,
            "organisation": org_public(principal["organisation"]) if membership else None,
            "permissions": [
                *PERMISSIONS[membership["role"]],
                *(
                    ["procurement:manage"]
                    if membership["role"] == "ADMIN"
                    or (membership["role"] == "EMPLOYEE" and membership.get("procurement_enabled"))
                    else []
                ),
                *(["procurement:request", "procurement:recommend"] if membership["role"] == "DOCTOR" and principal["organisation"].get("pharmacy_mode") == "internal" and {"ohc", "pharmacy"} <= set(principal["organisation"]["modules"]) else []),
                *(["procurement:approve"] if (membership["role"] == "DOCTOR" or membership["role"] in ("ADMIN", "EMPLOYEE") and membership.get("procurement_approver")) and principal["organisation"].get("pharmacy_mode") == "internal" and {"ohc", "pharmacy"} <= set(principal["organisation"]["modules"]) else []),
            ]
            if membership
            else ["organisations:manage", "platform-audit:read"],
        }
        if membership:
            result['access'] = access_snapshot(membership, principal['organisation'])
            result['user'].update(access_profile=membership.get('access_profile'), access_version=membership.get('access_version', 1), access_configured=is_configured(membership))
            if is_configured(membership):
                result['permissions'] = configured_permissions(membership, principal['organisation'])
        return result

    def login(self, audience, username, password, request_id):
        user = self.db.users.find_one({"username": username.strip().lower(), "kind": audience})
        valid = verify_password(password, user["password_hash"] if user else DUMMY_HASH)
        membership, org = None, None
        if user and audience == "organisation":
            membership = self.db.memberships.find_one({"user_id": user["_id"], "active": True})
            if membership:
                org = self.db.organisations.find_one({"_id": membership["organisation_id"], "active": True})
        valid = valid and bool(user and user["active"]) and (audience == "platform" or bool(org))
        organisation_id = membership["organisation_id"] if membership else None
        token = new_token()

        def action(session):
            if valid:
                # Serialize session creation with password reset/deactivation/suspension.
                fresh_user = self.db.users.find_one_and_update(
                    {"_id": user["_id"], "active": True, "password_hash": user["password_hash"]},
                    {"$inc": {"auth_version": 1}},
                    session=session,
                )
                if not fresh_user:
                    raise HTTPException(401, "Invalid username or password")
                if org:
                    if not self.db.organisations.find_one_and_update(
                        {"_id": org["_id"], "active": True}, {"$inc": {"lock_version": 1}}, session=session
                    ):
                        raise HTTPException(401, "Invalid username or password")
                    if not self.db.memberships.find_one(
                        {"user_id": user["_id"], "active": True}, session=session
                    ):
                        raise HTTPException(401, "Invalid username or password")
                inserted_session = self.db.sessions.insert_one(
                    persisted(
                        SessionDocument,
                        **{
                            "token_hash": token_hash(token),
                            "user_id": user["_id"],
                            "organisation_id": organisation_id,
                            "audience": audience,
                            "created_at": now(),
                            "expires_at": now() + timedelta(hours=self.settings.session_hours),
                        },
                    ),
                    session=session,
                )
                if request_context.get():
                    request_context.get()["session_id"] = str(inserted_session.inserted_id)
            self.audit(
                session,
                "auth.login",
                actor=user["_id"] if user else None,
                organisation_id=organisation_id,
                request_id=request_id,
                scope=audience,
                outcome="success" if valid else "failure",
            )

        self.transact(action)
        if not valid:
            raise HTTPException(401, "Invalid username or password")
        return token, self.snapshot(self.principal(audience, token))

    def logout(self, principal, request_id):
        def action(session):
            self.db.sessions.delete_one({"_id": principal["session_id"]}, session=session)
            self.audit(
                session,
                "auth.logout",
                principal["user"]["_id"],
                principal.get("membership", {}).get("organisation_id"),
                request_id=request_id,
                scope=principal["audience"],
            )

        self.transact(action)

    def change_password(self, principal, current, new, request_id):
        if current == new:
            raise HTTPException(422, "Choose a different password")
        digest = hash_password(new)

        def action(session):
            user = self.db.users.find_one({"_id": principal["user"]["_id"]}, session=session)
            if not verify_password(current, user["password_hash"]):
                raise HTTPException(400, "Current password is incorrect")
            self.db.users.update_one(
                {"_id": user["_id"]},
                {
                    "$set": {
                        "password_hash": digest,
                        "must_change_password": False,
                        "updated_at": now(),
                        "updated_by": user["_id"],
                    }
                },
                session=session,
            )
            self.db.sessions.delete_many({"user_id": user["_id"]}, session=session)
            self.audit(
                session,
                "auth.password_changed",
                user["_id"],
                principal.get("membership", {}).get("organisation_id"),
                request_id=request_id,
                scope=principal["audience"],
            )

        self.transact(action)

    def create_organisation(self, principal, data, request_id):
        if data.pharmacy_mode == "internal" and "pharmacy" in data.modules and "ohc" not in data.modules:
            raise HTTPException(422, "Internal Pharmacy requires the OHC module")
        timestamp = now()
        organisation_id = ObjectId()
        org = persisted(
            OrganisationDocument,
            **{
                "_id": organisation_id,
                "name": data.name,
                "slug": f"org-{organisation_id}",
                "modules": data.modules,
                "pharmacy_mode": data.pharmacy_mode,
                "active": True,
                "created_at": timestamp,
                "updated_at": timestamp,
                "created_by": principal["user"]["_id"],
                "updated_by": principal["user"]["_id"],
                "lock_version": 0,
            },
        )
        user = self.new_user(
            data.admin_username,
            data.admin_name,
            data.admin_password,
            "organisation",
            must_change=True,
            actor=principal["user"]["_id"],
        )

        def action(session):
            self.db.organisations.insert_one(org, session=session)
            self.db.users.insert_one(user, session=session)
            self.db.memberships.insert_one(
                persisted(
                    MembershipDocument,
                    user_id=user["_id"],
                    organisation_id=org["_id"],
                    role="ADMIN",
                    active=True,
                    created_at=timestamp,
                    updated_at=timestamp,
                    created_by=principal["user"]["_id"],
                    updated_by=principal["user"]["_id"],
                ),
                session=session,
            )
            self.audit(
                session,
                "organisation.created",
                principal["user"]["_id"],
                org["_id"],
                org["_id"],
                request_id,
                scope="platform",
                metadata={"modules": data.modules},
            )
            return org_public(org)

        return self.transact(action)

    def update_organisation(self, principal, target, changes, request_id):
        target = oid(target)

        def action(session):
            before = self.db.organisations.find_one({"_id": target}, session=session)
            if not before:
                raise HTTPException(404, "Organisation not found")
            mode = changes.get("pharmacy_mode", before.get("pharmacy_mode"))
            modules = changes.get("modules", before["modules"])
            if mode == "internal" and "pharmacy" in modules and "ohc" not in modules:
                raise HTTPException(422, "Internal Pharmacy requires the OHC module")
            if (
                "pharmacy_mode" in changes
                and mode != before.get("pharmacy_mode")
                and self.db.pharmacy_indents.find_one(
                    {"$or": [{"buyer_id": target}, {"suppliers.id": str(target)}]}, session=session
                )
            ):
                raise HTTPException(
                    409,
                    "Pharmacy mode cannot change after purchasing activity. Existing requests and orders must retain their ownership.",
                )
            org = self.db.organisations.find_one_and_update(
                {"_id": target},
                {
                    "$set": {**changes, "updated_at": now(), "updated_by": principal["user"]["_id"]},
                    "$inc": {"lock_version": 1},
                },
                return_document=True,
                session=session,
            )
            if not org:
                raise HTTPException(404, "Organisation not found")
            if changes.get("active") is False:
                self.db.sessions.delete_many({"organisation_id": target}, session=session)
            self.audit(
                session,
                "organisation.updated",
                principal["user"]["_id"],
                target,
                target,
                request_id,
                scope="platform",
                metadata={"before": {key: before.get(key) for key in changes}, "after": changes},
            )
            return org_public(org)

        return self.transact(action)

    def admin_lock(self, principal, session, organisation_id=None):
        if organisation_id is not None:
            return self.platform_organisation_lock(principal, organisation_id, session)
        return self.organisation_lock(principal, session, ["ADMIN"])

    def platform_organisation_lock(self, principal, organisation_id, session=None):
        """Validate the platform actor independently; never impersonate an organisation user."""
        if principal.get("audience") != "platform":
            raise HTTPException(403, "Superadmin access required")
        user = self.db.users.find_one(
            {
                "_id": principal["user"]["_id"],
                "kind": "platform",
                "active": True,
                "must_change_password": False,
            },
            session=session,
        )
        auth_session = self.db.sessions.find_one(
            {
                "_id": principal["session_id"],
                "user_id": principal["user"]["_id"],
                "audience": "platform",
                "expires_at": {"$gt": now()},
            },
            session=session,
        )
        if not user or not auth_session:
            raise HTTPException(401, "Please sign in again")
        organisation_id = oid(str(organisation_id))
        if session is not None:
            org = self.db.organisations.find_one_and_update(
                {"_id": organisation_id},
                {"$inc": {"lock_version": 1}},
                session=session,
            )
        else:
            org = self.db.organisations.find_one({"_id": organisation_id})
        if not org:
            raise HTTPException(404, "Organisation not found")
        return organisation_id

    def organisation_lock(self, principal, session, roles):
        organisation_id = principal["membership"]["organisation_id"]
        org = self.db.organisations.find_one_and_update(
            {"_id": organisation_id, "active": True}, {"$inc": {"lock_version": 1}}, session=session
        )
        fresh_user = self.db.users.find_one(
            {
                "_id": principal["user"]["_id"],
                "active": True,
                "must_change_password": False,
                "kind": "organisation",
            },
            session=session,
        )
        fresh_session = self.db.sessions.find_one(
            {
                "_id": principal["session_id"],
                "user_id": principal["user"]["_id"],
                "audience": "organisation",
                "expires_at": {"$gt": now()},
            },
            session=session,
        )
        if not fresh_user or not fresh_session:
            raise HTTPException(401, "Please sign in again")
        actor = self.db.memberships.find_one(
            {
                "organisation_id": organisation_id,
                "user_id": principal["user"]["_id"],
                "active": True,
            },
            session=session,
        )
        if not org or not actor:
            raise HTTPException(403, "Organisation access is no longer permitted")
        context = request_context.get()
        permission = required_permission(context.get('path', ''), context.get('method', 'POST'))
        configured = is_configured(actor)
        # Access changes take this same organisation lock and revoke sessions.
        # Fresh session validation above also protects payload-specific checks.
        if configured and permission and permission not in effective_permissions(actor, org):
            raise HTTPException(403, 'Your account does not have permission for this action. Ask your Administrator to review Staff & access.')
        if actor['role'] not in roles and not (configured and permission and allowed_for_role(permission, actor['role'])):
            raise HTTPException(403, 'Organisation access is no longer permitted')
        from .module_access import check_ohc

        check_ohc(org, request_context.get().get("path", ""))
        return organisation_id

    def create_user(self, principal, data, request_id, organisation_id=None):
        if data.procurement_enabled and data.role != "EMPLOYEE":
            raise HTTPException(422, "Only Employee accounts require delegated procurement access")
        if data.procurement_approver and data.role not in ("ADMIN", "EMPLOYEE"):
            raise HTTPException(422, "Designate an Administrator or Employee as Project Manager")
        user = self.new_user(
            data.username, data.name, data.password, "organisation", True, principal["user"]["_id"]
        )

        def action(session):
            org_id = self.admin_lock(principal, session, organisation_id)
            self.db.users.insert_one(user, session=session)
            self.db.memberships.insert_one(
                persisted(
                    MembershipDocument,
                    user_id=user["_id"],
                    organisation_id=org_id,
                    role=data.role,
                    procurement_enabled=data.procurement_enabled,
                    procurement_approver=data.procurement_approver,
                    created_at=user["created_at"],
                    updated_at=user["created_at"],
                    created_by=principal["user"]["_id"],
                    updated_by=principal["user"]["_id"],
                ),
                session=session,
            )
            self.audit(
                session,
                "user.created",
                principal["user"]["_id"],
                org_id,
                user["_id"],
                request_id,
                metadata={"role": data.role},
                scope=principal["audience"],
            )
            return user_public(user, data.role, data.procurement_enabled, data.procurement_approver)

        return self.transact(action, duplicate_detail="That username already exists. Choose another.")

    def update_user(self, principal, target, changes, request_id, organisation_id=None):
        submitted_changes = changes.copy()
        target = oid(target)

        def action(session):
            changes = submitted_changes.copy()
            org_id = self.admin_lock(principal, session, organisation_id)
            membership = self.db.memberships.find_one(
                {"user_id": target, "organisation_id": org_id}, session=session
            )
            if not membership:
                raise HTTPException(404, "User not found")
            new_role = changes.get("role", membership["role"])
            if changes.get("procurement_approver") and new_role not in ("ADMIN", "EMPLOYEE"):
                raise HTTPException(422, "Designate an Administrator or Employee as Project Manager")
            if new_role == "DOCTOR":
                changes["procurement_approver"] = False
            if changes.get("procurement_enabled") and new_role != "EMPLOYEE":
                raise HTTPException(422, "Only Employee accounts require delegated procurement access")
            if new_role != "EMPLOYEE" and "role" in changes:
                changes["procurement_enabled"] = False
            if target == principal["user"]["_id"]:
                raise HTTPException(409, "Ask another administrator to change your account")
            if changes.get("role") == "DOCTOR" and not self.db.doctors.find_one(
                {"organisation_id": org_id, "user_id": target},
                session=session,
            ):
                raise HTTPException(
                    422, "Create a linked Doctor record through Add Doctor before assigning this role"
                )
            removing_admin = (
                changes.get("active") is False or changes.get("role", membership["role"]) != "ADMIN"
            )
            if membership["role"] == "ADMIN" and membership["active"] and removing_admin:
                if (
                    self.db.memberships.count_documents(
                        {"organisation_id": org_id, "role": "ADMIN", "active": True}, session=session
                    )
                    <= 1
                ):
                    raise HTTPException(409, "The organisation must retain an active administrator")
            changes.update(prepare_changes(membership, self.db.organisations.find_one({'_id': org_id}, session=session), changes))
            update_meta = {"updated_at": now(), "updated_by": principal["user"]["_id"]}
            self.db.memberships.update_one(
                {"_id": membership["_id"]}, {"$set": {**changes, **update_meta}}, session=session
            )
            if "active" in changes:
                self.db.users.update_one(
                    {"_id": target}, {"$set": {"active": changes["active"], **update_meta}}, session=session
                )
            self.db.sessions.delete_many({"user_id": target}, session=session)
            self.audit(
                session,
                "user.updated",
                principal["user"]["_id"],
                org_id,
                target,
                request_id,
                metadata={"before": {key: membership.get(key) for key in changes}, "after": changes},
                scope=principal["audience"],
            )
            user = self.db.users.find_one({"_id": target}, session=session)
            return {**user_public(
                user,
                changes.get("role", membership["role"]),
                changes.get("procurement_enabled", membership.get("procurement_enabled", False)),
                changes.get("procurement_approver", membership.get("procurement_approver", False)),
            ), 'access_profile': changes.get('access_profile', membership.get('access_profile')),
                'access_version': changes.get('access_version', membership.get('access_version', 1)),
                'access_configured': is_configured({**membership, **changes})}

        return self.transact(action)

    def reset_password(self, principal, target, password, request_id, organisation_id=None):
        target, digest = oid(target), hash_password(password)

        def action(session):
            org_id = self.admin_lock(principal, session, organisation_id)
            if not self.db.memberships.find_one(
                {"user_id": target, "organisation_id": org_id}, session=session
            ):
                raise HTTPException(404, "User not found")
            if target == principal["user"]["_id"]:
                raise HTTPException(409, "Use My profile to change your own password")
            self.db.users.update_one(
                {"_id": target},
                {
                    "$set": {
                        "password_hash": digest,
                        "must_change_password": True,
                        "updated_at": now(),
                        "updated_by": principal["user"]["_id"],
                    }
                },
                session=session,
            )
            self.db.sessions.delete_many({"user_id": target}, session=session)
            self.audit(
                session,
                "user.password_reset",
                principal["user"]["_id"],
                org_id,
                target,
                request_id,
                scope=principal["audience"],
            )

        self.transact(action)

    def list_users(self, principal, page, size, search, organisation_id=None):
        org_id = (
            self.platform_organisation_lock(principal, organisation_id)
            if organisation_id is not None
            else principal["membership"]["organisation_id"]
        )
        memberships = list(self.db.memberships.find({"organisation_id": org_id}))
        roles = {m["user_id"]: m["role"] for m in memberships}
        query = {"_id": {"$in": list(roles)}}
        if search:
            import re

            query["$or"] = [
                {"name": {"$regex": re.escape(search), "$options": "i"}},
                {"username": {"$regex": re.escape(search), "$options": "i"}},
            ]
        users = list(
            self.db.users.find(query)
            .sort([("created_at", -1), ("_id", -1)])
            .skip((page - 1) * size)
            .limit(size)
        )
        linked_doctors = (
            {
                row["user_id"]
                for row in self.db.doctors.find(
                    {"organisation_id": org_id, "user_id": {"$in": [u["_id"] for u in users]}},
                    {"user_id": 1},
                )
            }
            if organisation_id is not None
            else set()
        )
        return {
            "items": [
                {
                    **user_public(
                        u,
                        roles[u["_id"]],
                        next(
                            (
                                m.get("procurement_enabled", False)
                                for m in memberships
                                if m["user_id"] == u["_id"]
                            ),
                            False,
                        ),
                        next((m.get("procurement_approver", False) for m in memberships if m["user_id"] == u["_id"]), False),
                    ),
                    **(
                        {"has_doctor_record": u["_id"] in linked_doctors}
                        if organisation_id is not None
                        else {}
                    ),
                    'access_profile': next(m.get('access_profile') for m in memberships if m['user_id'] == u['_id']),
                    'access_version': next(m.get('access_version', 1) for m in memberships if m['user_id'] == u['_id']),
                    'access_configured': next(is_configured(m) for m in memberships if m['user_id'] == u['_id']),
                }
                for u in users
            ],
            "total": self.db.users.count_documents(query),
            "page": page,
            "page_size": size,
        }

    def list_organisations(self, page, size, search, *, status="all", module="all"):
        import re

        query = {}
        if search.strip():
            literal = {"$regex": re.escape(search.strip()), "$options": "i"}
            query["$or"] = [{"name": literal}, {"slug": literal}]
        if status != "all":
            query["active"] = status == "active"
        if module == "none":
            query["modules"] = {"$size": 0}
        elif module != "all":
            query["modules"] = module
        # Facet rows and totals together. Account lookups run only for this page,
        # count actual organisation-kind logins, and never include clinical workers.
        result = list(
            self.db.organisations.aggregate(
                [
                    {"$match": query},
                    {"$sort": {"created_at": -1, "_id": -1}},
                    {
                        "$facet": {
                            "items": [
                                {"$skip": (page - 1) * size},
                                {"$limit": size},
                                {
                                    "$lookup": {
                                        "from": "memberships",
                                        "let": {"organisation": "$_id"},
                                        "pipeline": [
                                            {
                                                "$match": {
                                                    "$expr": {"$eq": ["$organisation_id", "$$organisation"]}
                                                }
                                            },
                                            {
                                                "$lookup": {
                                                    "from": "users",
                                                    "localField": "user_id",
                                                    "foreignField": "_id",
                                                    "pipeline": [{"$project": {"active": 1, "kind": 1}}],
                                                    "as": "account",
                                                }
                                            },
                                            {"$unwind": "$account"},
                                            {"$match": {"account.kind": "organisation"}},
                                            {
                                                "$group": {
                                                    "_id": None,
                                                    "total": {"$sum": 1},
                                                    "active": {
                                                        "$sum": {
                                                            "$cond": [
                                                                {"$and": ["$active", "$account.active"]},
                                                                1,
                                                                0,
                                                            ]
                                                        }
                                                    },
                                                }
                                            },
                                        ],
                                        "as": "account_counts",
                                    }
                                },
                            ],
                            "count": [{"$count": "total"}],
                        }
                    },
                ]
            )
        )[0]
        return {
            "items": [
                {
                    **org_public(o),
                    "user_count": o["account_counts"][0]["total"] if o["account_counts"] else 0,
                    "active_user_count": o["account_counts"][0]["active"] if o["account_counts"] else 0,
                }
                for o in result["items"]
            ],
            "total": result["count"][0]["total"] if result["count"] else 0,
            "page": page,
            "page_size": size,
        }

    def list_audit(self, principal, page, size, action=None, date_from=None, date_to=None):
        query = {"scope": principal["audience"]}
        if principal["audience"] == "organisation":
            query["organisation_id"] = principal["membership"]["organisation_id"]
        if action:
            query["action"] = action
        if date_from or date_to:
            query["timestamp"] = {}
            if date_from:
                query["timestamp"]["$gte"] = date_from
            if date_to:
                query["timestamp"]["$lte"] = date_to
        rows = []
        for record in (
            self.db.audit.find(query)
            .sort([("timestamp", -1), ("_id", -1)])
            .skip((page - 1) * size)
            .limit(size)
        ):
            rows.append(
                {
                    "id": str(record["_id"]),
                    "timestamp": record["timestamp"].isoformat(),
                    "action": record["action"],
                    "outcome": record["outcome"],
                    "actor_id": str(record["actor_id"]) if record["actor_id"] else None,
                    "organisation_id": str(record["organisation_id"]) if record["organisation_id"] else None,
                    "target_id": str(record["target_id"]) if record["target_id"] else None,
                    "request_id": record["request_id"],
                    "schema_version": record["schema_version"],
                    "actor_role": record["actor_role"],
                    "actor_name": record.get("actor_name"),
                    "actor_username": record.get("actor_username"),
                    "organisation_name": record.get("organisation_name"),
                    "source_app": record["source_app"],
                    "target_type": record["target_type"],
                    "module": record["module"],
                    "metadata": record["metadata"],
                    "request": record.get("request", {}),
                }
            )
        metrics = (
            {
                event["request_id"]: event
                for event in self.db.request_events.find(
                    {
                        "request_id": {"$in": [row["request_id"] for row in rows]},
                        "source_app": principal["audience"],
                    },
                    {"request_id": 1, "status_code": 1, "duration_ms": 1},
                )
            }
            if rows
            else {}
        )
        for row in rows:
            event = metrics.get(row["request_id"])
            row["http"] = {key: event[key] for key in ("status_code", "duration_ms")} if event else None
        return {"items": rows, "total": self.db.audit.count_documents(query), "page": page, "page_size": size}
