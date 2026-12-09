# Searchable Agency picker

Agency filters and entry fields now use a shared accessible combobox with a scrollable list, incremental loading, keyboard selection, clearing, loading/error states and retry. Opening the list browses agencies alphabetically; typing searches all matching agencies in the current company. Scrolling near the end loads the next page, and Show more agencies is also available for keyboard users. The former first-20-only native datalist has been removed.

The read-only /workers/contractors endpoint now accepts page and page_size (1–100 per page) and returns items, total, page, page_size and has_more. The default page size remains 20 for existing API clients; the shared picker requests 50 at a time. Names continue to be derived from this company's non-deleted workers, trimmed and deduplicated for display as before. Searches are case-insensitive literal substrings. Stored agency spellings, worker details and passwords are not changed.

The control is reused by Workers and Pre-employment filters and by shared worker forms: registration, Edit worker, Pre-employment candidate details, ID Renewal's worker editor, OPD registration and FCACC registration. Existing agency details remain filled in. Entry forms still allow a new agency name; choosing a suggestion notifies the existing native duplicate-review listeners and preserves FormData submission. Selection alone never saves a worker.

The popup uses the browser's top layer to remain visible above scrolling native dialogs, with viewport-aware placement, touch-sized options, outside-click/Tab/Escape dismissal and aria combobox/listbox semantics. Requests are cancelled or ignored when the query, user/company context or popup changes so older results do not replace newer ones or appear across companies.

## Validation

Six MongoDB integration tests passed in a disposable container isolated from the production database: complete pagination through 303 agencies, search beyond A, literal punctuation, company/deleted-worker isolation, empty/out-of-range pages and unchanged source documents. OpenAPI pagination bounds were also verified in the prepared API image. The temporary test database/container was removed.

Browser checks at 1440, 390 and 320px passed with dummy data: all 130 fixture agencies reachable, scrolling and explicit Show more, search, keyboard/clear controls, Workers and Pre-employment filtering, registration/new names, saved details in candidate and renewal forms, OPD registration, top-layer placement, error retries, stale-response rejection, company isolation and no business writes. Published assets were additionally tested at itrosh.com on desktop/mobile, including propagation to duplicate-worker checking. All API calls in those browser checks were intercepted by dummy fixtures.

Focused ESLint, Python correctness lint and Ruff for the new helper/tests passed. The unrelated pre-existing import-order warning in main.py was left unchanged. The production organisation build passed.

A read-only live check reached all 832 distinct non-empty agency names over 17 pages and matched the independent set of saved agency values. This includes all letters without a hidden first-page limit. Canonical before/after hashes and counts match across all 61 record collections, excluding audit/request/session telemetry. No existing records or passwords were changed.

## Deployment

Live at https://itrosh.com/ohc/.

Only the OHC API and organisation frontend were updated from their exact existing image bases. Nine unrelated containers retained their original IDs, images and running states. No Akshar services or data were modified. HTTPS and the organisation/administrator pages pass public readiness checks.

Images: ohc-agency-search-api:20261209 and ohc-agency-search-web-org:20261209.

Backup/rollback directory: /opt/ohc-rx10/backups/agency-search-20261209.

Local evidence: D:/CodexReleases/ohc-fab-density-tools/agency-picker/browser-result.json and live-browser-result.json; agency-api-test-result.txt, agency-live-backend-result.json, agency-final-verification.json and agency-records.before.json / agency-records.after.json in the tools directory.

SSH credentials remain in an ignored local .env, excluded from Git and release artifacts.
