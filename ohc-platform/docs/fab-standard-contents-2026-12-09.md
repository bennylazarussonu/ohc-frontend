# Standard contents for new First Aid Boxes

New boxes in the OHC company load the client's supplied contents automatically, using the existing medicine catalogue identities and current versions. Targets remain editable before saving. Existing boxes, stock, check dates, expiry dates and passwords are untouched.

The submitted 34 rows contain CREPE_BANDAGE_ROLL_4INCH twice at one roll each. Both quantities are preserved as a single target of two rolls, giving 33 distinct catalogue items. This is disclosed in the form. All supplied names, sizes, strengths and categories were checked against the current company catalogue; all 33 distinct entries matched exactly. No medicines were created or changed.

The company-specific default is defined in backend/app/fab_standard_contents.py. Other companies retain their existing suggested-template path. Explicitly requesting an existing source box still uses the existing copy path. Loading a standard is read-only and does not backfill existing boxes. Missing or ambiguous catalogue identities are reported without strength/size substitutions; the new-box form blocks saving an incomplete company standard until the catalogue is resolved and reloaded.

The form uses standard targets only by default. Opening stock requires the separate existing-supplies option, editable counts and explicit confirmation. Use target quantities is a convenience for those confirmed opening counts. Expiry dates, last-check dates and REPLACED remarks from the client's sample are not part of the default. Restoring the standard asks before replacing draft items and clears opening confirmation. OHC dispensary integration and the preview-only replacement form are unchanged.

## Validation

- Six backend tests: approved quantities/order, no fabricated stock metadata, missing-strength rejection, ambiguous-match rejection, custodian restriction, company isolation and explicit source-box behavior.
- Nine existing register/export tests passed.
- Desktop Doctor (1600px), mobile Administrator (390px) and opening-stock flow (1280px) tested with dummy data. Automatic loading, quantity edits, removing/restoring items, separate targets-only and confirmed-opening payloads, confirmation invalidation after edits, failed-load retry, missing-item blocking, cancellation without writes and horizontal overflow were checked. No browser errors or real registration writes.
- Focused ESLint and Ruff passed; production organisation build passed.
- 230 unrelated UI runtime sources match the captured live source, allowing for Windows line endings.

## Release status

Published at https://itrosh.com on the replacement server provided by the owner. The root address opens /ohc/; the administrator interface remains at /ohc-admin/. Both www and plain HTTP redirect to the HTTPS canonical address. OHC UI links received by the replacement server on the previous host redirect to the new domain; other application routes are unchanged.

The existing OHC installation and database were already running on the replacement server. No database migration or password reset was performed. The API and organisation frontend were updated from their exact existing image bases with the five scoped source changes. The API's organisation and platform origins now use https://itrosh.com. The migrated Docker network is declared external in the release override, preserving the existing network and other services. Both services passed readiness checks.

HTTPS certificates cover itrosh.com and www.itrosh.com. A separate certificate-renewal timer is active, and its renewal dry run passed. Existing certificate renewal jobs were preserved. The domain's A record points to the owner-provided replacement server, and www is a CNAME to itrosh.com.

Public deployment validation passed: organisation and administrator pages return 200; anonymous sign-in is visible on mobile; valid new-domain CSRF checks succeed while unrelated origins are rejected. Published assets were tested with intercepted dummy APIs for Doctor desktop (1600px) and Administrator mobile (390px), including all default contents, quantity edits, a dummy creation payload and no horizontal overflow. No real registration or clinical write was made. A direct read-only runtime check resolved all 33 distinct catalogue items from the supplied 34 rows.

Before-and-after canonical hashes and counts match across all 61 clinical, catalogue, user and configuration record collections (excluding request/session/audit telemetry). Nine unrelated containers retained their original IDs, images and running states. Akshar services and data were not modified.

SSH credentials are stored only in the ignored local .env and were not committed or pushed. The credential file is not part of any release artifact or container image.

Release backup and rollback files: /opt/ohc-rx10/backups/fab-standard-contents-20261209 on the replacement server. Local verification evidence: D:/CodexReleases/ohc-fab-density-tools/standard-contents/itrosh-live-browser-result.json, itrosh-public-http.json, itrosh-records.before.json, itrosh-records.after.json and itrosh-final-verification.json. Production image tags: ohc-fab-standard-api:20261209 and ohc-fab-standard-web-org:20261209.
