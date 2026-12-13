# Combined pre-employment examination workspace

The active worker's Vitals and Vision are entered on one page within the normal organisation workspace. The existing sidebar, global header and Examination parameters queue remain available. Corrected and uncorrected vision and their separate wording shortcuts stay visible. Small screens stack the sections, retain touch-sized inputs and keep save controls inside the workspace.

Opening a worker uses the examination returned by registration. Browsing other tabs retains both drafts; refreshing resumes saved findings. Normal shortcuts require an explicit click and confirmation before replacing different results. Saving requires review of both sections. Invalid partial corrected vision prevents the entire save.

`POST /preemployment/{id}/examination` validates both sections, applies the existing examination permission and tenant/version/status guards, and writes both sections in one audited transaction. No migration or record backfill is included. Existing individual station routes and the Examination parameters queue retain their behavior. Doctor review and declaring an outcome remain explicit subsequent actions.

Validation: component tests for combined saving, partial corrected results, conflicts and draft retention; existing wording/vision regression tests; disposable-database integration checks for atomic validation, computed readings, tenant isolation, authorization and concurrency; browser checks using intercepted dummy data for Administrator and Doctor at desktop/tablet/mobile sizes. Production verification compares application record fingerprints and passwords before/after and checks unrelated containers are unchanged.
