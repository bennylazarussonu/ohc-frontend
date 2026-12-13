# Compact OPD workflow

Observations span the page above the clinical notes. Complaint, assessment and examination
notes share a compact desktop row; prescription and advice each use the full available width.
Mobile uses a single reading order. The existing patient header and Save action stay sticky.

Wording shortcuts open in a separate drawer. Choices and preview edits stay in the drawer
until **Apply wording**. Closing and reopening retains the draft; changes in the underlying
clinical note are respected when the drawer is reopened. Shortcuts do not add medicines.

The catalogue dose unit is only an editable default. A doctor may select a unit in a prescription
even when its medicine master has no unit. The API validates and preserves that visit's chosen
unit, including corrections. It does not update the catalogue or rewrite other prescriptions.
Entering a numeric dose still requires a valid unit on the same prescription.

Administrators may add their own clinical credentials at **Settings / Doctors / My clinical profile**.
The profile belongs to the authenticated account and organisation; it requires a clinical name,
qualification and registration number. It creates no new login and changes no password.
New consultations select that profile by user ID. Existing completed consultations retain their
saved clinician and certification snapshot. If the account has no clinical profile, the user can
choose the actual treating doctor or enter their own credentials first.

Profile updates use a version check and audit entry. Duplicate registration numbers, cross-tenant
lookups and non-Administrator self-profile writes are rejected. Deployment performs no backfill,
clinical record updates, credential provisioning or stock movements.
