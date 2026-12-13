# Field-specific examination wording

Pre-employment findings and ID Renewal now put a clipboard icon beside each wording-enabled note. Each icon opens a side panel containing only that note, its applicable organisation wording and an editable preview. Applying changes only the selected field. Closing retains that field's draft independently of other panels.

Pre-employment's multi-field normal/Unfit wording actions are replaced by individual actions. Fitness remains an explicit choice on the main form. In an Unfit examination, each affected finding offers its own Unfit wording. Applying certificate-refusal wording does not change the impression, recommendation or fitness notes.

Renewal General condition and Remarks have separate panels. Choosing Unfit remains an explicit assessment action on the main form; the Remarks panel then offers deferred wording while preserving custom remarks. Applying wording never changes assessment or ID validity. Returning to Fit keeps custom remarks and removes only the generated deferral line.

Both Vision notes also have independent panels. Generated wording uses the selected note's entered readings, and applying it leaves the other note and measured readings unchanged.

Browsing, editing a panel preview or closing it does not invalidate Doctor review. Applying changed findings clears approval and requires a new review. Finalized Pre-employment reports do not gain wording actions; saved Renewal corrections retain their existing permissions and save flow. Existing finalization, renewal preview/confirmation and record validation are unchanged. No API, data migration, credentials or existing reports are changed by this UI release.

Validation covers each findings field, independent drafts, single-field application, Unfit constraints, review invalidation, nested dialogs, retained workspaces and read-only reports. Admin/Doctor browser checks use mocked API responses on desktop 1440/1050 and mobile 390/320, with no real clinical writes.
