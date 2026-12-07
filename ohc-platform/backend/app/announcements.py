"""Organisation announcement board; expiry is enforced at read time."""

from datetime import datetime, timedelta, timezone

from bson import ObjectId
from fastapi import HTTPException

from .documents import NotificationDocument, persisted


def now():
    return datetime.now(timezone.utc)


def public(notice, legacy_publisher_name=None):
    status = notice["status"]
    if status == "active" and notice["expires_at"] <= now():
        status = "expired"
    publisher_name = notice.get("publisher_name") or legacy_publisher_name
    return {
        "id": str(notice["_id"]),
        "title": notice["title"],
        "message": notice["message"],
        "status": status,
        "category": notice.get("category", "general"),
        "priority": notice.get("priority", "normal"),
        "publisher": {
            "id": str(notice["created_by"]) if publisher_name and notice.get("created_by") else None,
            "name": publisher_name,
        },
        **{
            key: notice[key].isoformat(timespec="milliseconds") if notice.get(key) else None
            for key in ["created_at", "updated_at", "published_at", "expires_at", "unpublished_at"]
        },
    }


class Announcements:
    def __init__(self, service):
        self.service = service
        self.db = service.db

    @staticmethod
    def visible(principal, active_only=False):
        query = {"organisation_id": principal["membership"]["organisation_id"]}
        if active_only or principal["membership"]["role"] != "ADMIN":
            query.update(status="active", expires_at={"$gt": now()})
        return query

    def list(self, principal, page, page_size):
        query = self.visible(principal)
        rows = list(
            self.db.notifications.find(query)
            .sort([("created_at", -1), ("_id", -1)])
            .skip((page - 1) * page_size)
            .limit(page_size)
        )
        publishers = self.legacy_publishers(rows, principal["membership"]["organisation_id"])
        return {
            "items": [public(row, publishers.get(row.get("created_by"))) for row in rows],
            "total": self.db.notifications.count_documents(query),
        }

    def legacy_publishers(self, rows, organisation_id, session=None):
        """Bound lookup to this page and organisation, including inactive former publishers."""
        ids = {
            row.get("created_by") for row in rows if not row.get("publisher_name") and row.get("created_by")
        }
        if not ids:
            return {}
        members = self.db.memberships.find(
            {"organisation_id": organisation_id, "user_id": {"$in": list(ids)}},
            {"user_id": 1},
            session=session,
        )
        member_ids = [row["user_id"] for row in members]
        return {
            row["_id"]: row["name"]
            for row in self.db.users.find(
                {"_id": {"$in": member_ids}, "kind": "organisation"},
                {"name": 1},
                session=session,
            )
        }

    def count(self, principal):
        return {"count": self.db.notifications.count_documents(self.visible(principal, active_only=True))}

    @staticmethod
    def future(expiry):
        if expiry <= now():
            raise HTTPException(422, "Choose an expiry date and time in the future")
        return expiry

    def create(self, principal, data, request_id):
        def action(session):
            org_id = self.service.admin_lock(principal, session)
            timestamp = now()
            notice = persisted(
                NotificationDocument,
                organisation_id=org_id,
                title=data.title,
                message=data.message,
                category=data.category,
                priority=data.priority,
                publisher_name=principal["user"]["name"],
                created_at=timestamp,
                updated_at=timestamp,
                created_by=principal["user"]["_id"],
                updated_by=principal["user"]["_id"],
                published_at=timestamp,
                expires_at=self.future(data.expires_at or timestamp + timedelta(hours=24)),
            )
            self.db.notifications.insert_one(notice, session=session)
            self.service.audit(
                session,
                "notification.created",
                principal["user"]["_id"],
                org_id,
                notice["_id"],
                request_id,
                metadata={"after": self.metadata(notice)},
            )
            return public(notice)

        return self.service.transact(action)

    @staticmethod
    def metadata(notice):
        return {
            **{key: notice[key] for key in ["title", "message", "status", "expires_at"]},
            "category": notice.get("category", "general"),
            "priority": notice.get("priority", "normal"),
            "publisher_name": notice.get("publisher_name"),
        }

    def mutate(self, principal, target, request_id, changes=None):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Notification not found")
        if changes == {}:
            raise HTTPException(422, "Provide a notification change")

        def action(session):
            org_id = self.service.admin_lock(principal, session)
            query = {"_id": ObjectId(target), "organisation_id": org_id}
            notice = self.db.notifications.find_one(query, session=session)
            if not notice:
                raise HTTPException(404, "Notification not found")
            before = self.metadata(notice)
            if changes is None:
                self.db.notifications.delete_one(query, session=session)
                event = "notification.deleted"
            else:
                if notice["status"] != "active" or notice["expires_at"] <= now():
                    raise HTTPException(409, "Expired or unpublished notifications cannot be edited")
                if "expires_at" in changes:
                    self.future(changes["expires_at"])
                if not notice.get("publisher_name"):
                    notice["publisher_name"] = self.legacy_publishers([notice], org_id, session).get(
                        notice.get("created_by")
                    )
                notice.setdefault("category", "general")
                notice.setdefault("priority", "normal")
                notice.update(changes, updated_at=now(), updated_by=principal["user"]["_id"])
                event = "notification.updated"
                if changes.get("status") == "inactive":
                    notice["unpublished_at"] = now()
                    event = "notification.unpublished"
                self.db.notifications.replace_one(query, notice, session=session)
            self.service.audit(
                session,
                event,
                principal["user"]["_id"],
                org_id,
                notice["_id"],
                request_id,
                metadata={"before": before, "after": self.metadata(notice) if changes is not None else None},
            )
            return public(notice) if changes is not None else None

        return self.service.transact(action)
