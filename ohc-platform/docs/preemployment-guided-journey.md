# Starting and resuming a pre-employment examination

Previously, CandidateEntry returned the examination record but its parent discarded it and switched to the general parameters queue. That queue intentionally excludes examinations with completed Vitals and Vision, and has independent search/date/page filters. The result could be a success message above an empty table instead of the selected worker's next step.

Start now opens the exact returned examination in a focused workspace. It follows the next incomplete step: Vitals, Vision, then Doctor review. This also supports the existing API's return of an already ongoing examination. Saving a station continues to the next permitted step. Staff without the next step's permissions see an explicit hand-off state. Fitness is never selected or declared automatically.

The worker, examination number, progress and next action remain visible. Back closes the current editor without discarding that station's draft. Browsing another Pre-employment tab shows a persistent Resume examination action. The examination ID is retained in the URL, so a reload retrieves the same tenant-scoped record without posting another creation request. All examinations and Choose another worker remain explicit navigation choices. Existing filters, queues, final review/confirmation, version checks and organisation boundaries remain unchanged.

This is a frontend change. No migration, password update or automatic change to existing clinical records accompanies the release. Tests use dummy API responses, including an empty queue, an already-ready examination, a failed station save and browser refresh.
