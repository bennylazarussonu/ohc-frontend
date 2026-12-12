# Quiet medicine search and master dose units

New prescription entry starts with an empty search. It neither displays medicine cards nor requests a medicine list when an empty field receives focus. Results appear only after entering a search or explicitly enabling favourites with the star icon at the right edge of the search control. Clearing a normal search hides the results. Opening Add medicine starts in normal search mode again.

The favourites action is icon-only, with an accessible label, tooltip and pressed state. Existing per-medicine favourite stars remain available in search results and selected rows. Favourites remain scoped to the signed-in user and organisation through the existing API.

Selecting a new medicine copies its `dose_unit` directly from the medicine master. It no longer guesses tablet or capsule from the name. An empty master unit stays empty for explicit manual selection; saved prescriptions retain their own units even if the current master differs. Clinical and stock calculations are unchanged.

The medicine master entry/edit form now exposes Dose unit and includes it in the existing catalogue payload. Other edits retain the saved unit. No master data is automatically updated or inferred.

## Verification

- The pre-fix regression run reproduced four failures: starting suggestions/list requests, missing corner action, and incorrect guessed units for both configured and blank master units.
- All 13 targeted React tests pass after the change, including master entry/edit, saved-unit preservation, picker stability and Administrator consultation completion.
- Production build, targeted ESLint and whitespace checks pass.
- Browser checks cover 1440, 1050, 390 and 320 px layouts, Administrator and Doctor flows, empty search with zero initial list requests, explicit favourites, search clearing, master-unit selection, no guessing for missing units, prescription saving and the master Dose unit form.
- All browser API calls use dummy responses. Test catalogue entries and consultations never reach production storage.

## Release

Organisation web release: `/opt/ohc-rx10/backups/quiet-prescription-20261212-133657`.

Only the organisation web image and the three corresponding UI source files are updated. The existing API already supports the master dose-unit field. No database migration, permission changes, prescription rewrite or password changes are required. The existing Compose chain, automatic network addressing and previous web assets are retained.

All 61 application collection hashes and counts match immediately before and after deployment. All 17 other containers retain their IDs, images and running states. Public web and readiness endpoints return 200.
