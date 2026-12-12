# Administrator consultation and prescription favourites

Administrators with OPD completion permission can select an available treating Doctor from their own organisation and save a completed OPD. They can also complete an existing waiting consultation. The Administrator remains the recorder; the selected Doctor's certification snapshot is saved with the encounter. An explicit secondary action still allows saving a new visit for later Doctor consultation.

A single available Doctor is selected automatically. Multiple available Doctors require a selection. Missing or unavailable profiles cannot complete the visit. Doctors continue to use their own profiles. The treating Doctor snapshot of an already completed encounter remains unchanged when correcting notes.

Long favourite medicine names now wrap within their buttons. The complete name remains visible, including names with underscores and no spaces, without overlapping adjacent buttons or the advice panel.

## Verification

- Three React regression tests cover Administrator completion, multiple-Doctor selection with intentional queuing, and no available Doctor.
- Eight integration tests exercise the real OPD service against an isolated disposable MongoDB replica set, including organisation isolation, inactive Doctors, restricted staff, and completed snapshot preservation. The exact candidate API image passed these tests before activation.
- Browser checks against the built application cover new and waiting consultations at desktop 1440 px, mobile 390 px and narrow mobile 320 px, plus the Doctor flow at 390 px. All API responses use dummy data; no real records are written.
- Favourite text boundary checks fail on the original code and pass on the fix at 1440, 1050, 390 and 320 px.
- Targeted ESLint, Ruff, whitespace validation and the organisation production build pass.

## Release

Published only the ITROSH organisation web and API on 12 December 2026. Images extend the exact previously running images and retain previous hashed web assets. The existing Compose chain and automatic network addressing are preserved. No database migration or backfill is required.

Server backup and rollback state: `/opt/ohc-rx10/backups/admin-consultation-20261212-100323`.

Immediately before and after deployment, hashes and counts of all 61 application collections matched, including users, passwords and clinical records. All 16 unrelated containers retained their original IDs, images and running states. Public web and readiness endpoints returned 200; an unauthenticated OPD request remained 401.

Existing waiting visits stay waiting until an authorised user opens the consultation, selects its treating Doctor and explicitly finishes it. No existing visit is automatically completed.
