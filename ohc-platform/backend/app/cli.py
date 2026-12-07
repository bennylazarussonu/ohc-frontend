import argparse
import json
from getpass import getpass
from pathlib import Path

from fastapi import HTTPException
from pydantic import ValidationError

from .bulist_setup import run_import
from .config import get_settings
from .database import connect
from .fab_setup import run_setup
from .maintenance import expire_worker_ids
from .service import Service


def main():
    parser = argparse.ArgumentParser(description="OHC platform maintenance")
    parser.add_argument(
        "command", choices=["bootstrap", "expire-worker-ids", "bu-import", "fab-import", "fab-medicines"]
    )
    parser.add_argument("--file", help="Workbook path (.xlsx or .xls)")
    parser.add_argument("--apply", action="store_true", help="Apply the import; default is preview only")
    parser.add_argument(
        "--sheet", action="append", default=[], help="FAB worksheet name; repeat for each selected sheet"
    )
    parser.add_argument(
        "--zone-map", help="JSON object mapping selected FAB sheet names to real organisation zone IDs"
    )
    parser.add_argument(
        "--create-missing",
        action="store_true",
        help="FAB inventory setup: create reviewed missing medicines atomically",
    )
    parser.add_argument(
        "--preview-digest", help="Exact digest from the reviewed FAB preview; required for --apply"
    )
    args = parser.parse_args()
    imports = ["bu-import", "fab-import", "fab-medicines"]
    if args.command in imports and not args.file:
        parser.error("Import requires --file")
    if args.command not in imports and (args.file or args.apply):
        parser.error("--file and --apply are only available for imports")
    if args.command not in ["fab-import", "fab-medicines"] and (
        args.sheet or args.zone_map or args.create_missing or args.preview_digest
    ):
        parser.error("FAB options are only available for fab-import and fab-medicines")
    if args.command == "fab-medicines" and (args.zone_map or args.create_missing):
        parser.error("fab-medicines uses no zone map or --create-missing option")
    if args.command.startswith("fab-") and args.apply and (not args.sheet or not args.preview_digest):
        parser.error("FAB apply requires --sheet and --preview-digest from a reviewed preview")
    if args.preview_digest and not args.apply:
        parser.error("--preview-digest is only used with --apply")
    settings = get_settings()
    client, db = connect(settings)
    try:
        service = Service(client, db, settings)
        if args.command in ["fab-import", "fab-medicines"]:
            from .workbooks import MAX_IMPORT_BYTES

            with Path(args.file).open("rb") as workbook:
                payload = workbook.read(MAX_IMPORT_BYTES + 1)
            zone_map = None
            if args.zone_map:
                try:
                    with Path(args.zone_map).open("rb") as mapping:
                        source = mapping.read(65537)
                    if len(source) > 65536:
                        raise ValueError("Zone map is too large")
                    zone_map = json.loads(source)
                except (ValueError, UnicodeError):
                    raise SystemExit("Provide a valid JSON zone mapping no larger than64KB") from None
            username = input("Organisation Admin/Doctor username: ").strip()
            password = getpass("Password: ")
            result = run_setup(
                service,
                username,
                password,
                payload,
                args.sheet,
                apply=args.apply,
                expected_digest=args.preview_digest,
                zone_map=zone_map,
                create_missing=args.create_missing,
                mode="medicines" if args.command == "fab-medicines" else "inventory",
            )
            print(json.dumps(result, indent=2))
            return
        if args.command == "bu-import":
            from .workbooks import MAX_IMPORT_BYTES

            with Path(args.file).open("rb") as workbook:
                payload = workbook.read(MAX_IMPORT_BYTES + 1)
            username = input("Organisation Admin/Doctor username: ").strip()
            password = getpass("Password: ")
            result = run_import(service, username, password, payload, apply=args.apply)
            print(json.dumps(result, indent=2))
            return
        if args.command == "expire-worker-ids":
            print(f"Expired worker IDs: {expire_worker_ids(service)}")
            return
        username = input("Platform owner username: ").strip()
        name = input("Full name: ").strip()
        password = getpass("Password (12+ characters): ")
        if password != getpass("Confirm password: "):
            raise SystemExit("Passwords do not match")
        owner = service.bootstrap(username, name, password)
        print(f"Platform owner '{owner['username']}' created. No organisation access was granted.")
    except (ValidationError, HTTPException) as error:
        # ValidationError text includes input values; never print it for credentials.
        raise SystemExit(
            error.detail
            if isinstance(error, HTTPException)
            else "Check username, name and password requirements"
        ) from None
    finally:
        client.close()


if __name__ == "__main__":
    main()
