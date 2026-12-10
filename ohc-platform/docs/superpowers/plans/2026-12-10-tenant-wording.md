# Tenant wording implementation plan

**Goal:** Give Administrators and Doctors a simple Settings editor for their organisation's reusable wording, applied across OHC and standalone pharmacy workflows.

**Architecture:** A shared, typed catalogue supplies current defaults and approved placeholders. A versioned organisation-owned settings record stores overrides; transactions validate current role and membership, and append a change history. Forms resolve wording through an organisation-keyed provider. New documents snapshot print wording; legacy reports retain legacy text.

**Tech stack:** Existing React, FastAPI, Pydantic and MongoDB; no new service or authentication system.

**Spec:** Approved assessment in this chat, including ADMIN/DOCTOR editing, desktop/mobile support, tenant isolation, and preservation of existing clinical records and passwords.

## Constraints and review focus

- Never accept an organisation ID from settings input; derive ownership from the authenticated membership.
- Switching organisations or receiving stale requests must never show the previous organisation's wording.
- Preserve typed drafts, saved notes, historical prescriptions and report wording.
- Only allow documented placeholders; require the measurement/location placeholders that preserve entered facts.
- Surface failed loads and concurrent edits; never report an unsaved change as saved.
- Preserve all existing records during deployment; use disposable data for write tests. Do not touch Akshar.

## Tasks

1. Add failing backend tests for catalogue validation, literal placeholder rendering, tenant isolation, role checks, conflicts, reset and append-only history. Implement `wording_templates.py`, shared `wording_catalog.json` and authenticated routes.
2. Implement the Settings page: module/search selectors, template list, one editor and preview, save/reset/history. Register the route and ADMIN/DOCTOR navigation. Add organisation-keyed loading/provider and fail/retry handling.
3. Connect existing findings, renewal/FCACC, OPD, vision/identification and pharmacy shortcuts. Add snapshots for configurable report text to newly created documents, with fixed legacy fallbacks for older reports. Preserve all clinical decisions and numeric logic.
4. Test isolated Mongo and browser flows at desktop and mobile sizes, including two organisations, stale requests, existing-note preservation, reset/conflict/error handling and printed documents. Build and review the complete diff.
5. Deploy scoped API/frontend overlays on itrosh.com, verify live assets with intercepted dummy API data, compare before/after collection fingerprints and unrelated containers, then commit and push the feature branch.

## Execution ledger

- Planning: working in the dedicated clean release clone, new branch `ohc-platform/tenant-wording`, preserving the user's original workspace.

- Implemented: 61 templates across eight groups, one editor/preview, optional note shortcuts, role-scoped editing, organisation-owned overrides, reset and history.
- Review fixes: administrative module/access exemptions for supplier-only tenants; 1500-character certification expansion budget; tenant wording in generated renewal drafts; reviewed-preview version binding; stable original-preview retry fingerprints.
- Preservation ruling: the running release contained newer stock-distribution and prescription quick-fill work than the Git baseline. Preserved the live module, router registration and seven UI files; applied wording changes on top of the live OPD form.
- Validation: 13 backend tests passed in a disposable Mongo namespace including the full app access middleware and saved-preview retries. Eight React tests and five built-app role/viewport browser flows passed. Seven old pre-employment/renewal tests fail identically on the unchanged baseline because they expect earlier UI labels; no new failures were introduced in those checks.
- No production settings, clinical records or passwords were edited for testing. Browser write requests were intercepted with dummy responses.

- Published: https://itrosh.com/ohc/?view=template-wording using scoped API/web overlays. The exact API image passed all 13 backend tests before activation; public health and authenticated-route registration verified afterward.
- Preservation verified: canonical before/after fingerprints of all 61 existing non-session/non-analytics collections are identical, including users/password hashes. Nine unrelated containers retain the same IDs, images and running states. Akshar was not accessed or changed.
- Rollback/source backups: `/opt/ohc-rx10/backups/tenant-wording-20261210`. Frontend image retains previously published hashed assets for already-open browsers.
