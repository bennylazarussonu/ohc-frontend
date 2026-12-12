# Compact OPD header and worker context

The OPD title and section navigation now share a desktop row. Mobile uses the existing clinical section dropdown, retaining mounted drafts when switching between records, the consultation queue and new OPD entry.

The repeated New OPD panel title is visually hidden. The worker summary has tighter padding, aligned actions and a compact identity disclosure instead of a separate large panel. The Administrator's treating-Doctor label, selector and help text share a desktop row. Mobile retains readable labels, a 44 px selector and 44 px action targets. All styles are scoped to the OPD workspace and screen media; report printing is unaffected.

## Verification

Compared the original built application with the new production build using the same dummy worker, including a long name and long agency name:

| Viewport | Original first complaint field offset | Compact offset | Space recovered |
| --- | ---: | ---: | ---: |
| Desktop 1440 px | 532 px | 298 px | 234 px |
| Tablet 1050 px | 584 px | 366 px | 218 px |
| Mobile 390 px | 760 px | 529 px | 231 px |
| Narrow mobile 320 px | 826 px | 549 px | 277 px |

Browser checks cover keyboard expansion of identity details, draft retention across section changes, no horizontal overflow, long medicine-name containment, new and waiting Administrator consultations, and the Doctor consultation flow. Dummy API responses prevent production record writes. The three Administrator save regression tests, targeted ESLint, production build and whitespace checks pass.

## Deployment

Published only the organisation web service at `https://itrosh.com/ohc/` on 12 December 2026. The current API, database, administration site and all unrelated services remain in place. All 61 application collection hashes and counts match before and after deployment; all 17 other containers retain their IDs, images and running states.

Release and rollback state: `/opt/ohc-rx10/backups/compact-opd-20261212-101412`.

No migrations, clinical-record changes, password changes or new permissions are involved.
