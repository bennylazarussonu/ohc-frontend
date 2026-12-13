# Full-screen active examination

Only the focused Start examination journey uses the full viewport for Vitals, Vision and Doctor review. The worker, examination number and progress remain in the fixed header. Back and Save/Continue remain at the bottom; the form content scrolls independently. Vitals keeps four fields per row on desktop and two on mobile. Existing form validation, explicit review, optimistic version checks, draft retention and saving behavior are retained.

Examination parameters, its filters and its queue-opened dialogs are unchanged. The full-screen layout is scoped to the active journey and does not affect other modules or clinical records. This release changes frontend presentation only; no migrations, password changes or automatic clinical updates are performed.
