import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PreemploymentFindings } from '../src/preemployment-findings.jsx';
import { medicalFields, MedicalReportDialog } from '../src/preemployment-report.jsx';
import { VisionFields, visionFields } from '../src/clinical-examination-fields.jsx';
import { RenewalExaminationFields } from '../src/renewal-examination-fields.jsx';
import { FieldWording } from '../src/field-wording.jsx';

it.each(medicalFields)('opens only %s in Pre-employment and applies only that note', async (key, label) => {
  const findings = Object.fromEntries(medicalFields.map(([name]) => [name, `Saved ${name}`]));
  const changed = vi.fn();
  render(<PreemploymentFindings fields={medicalFields} findings={findings} editable fitness="Fit" onDraftChange={changed} />);
  await userEvent.click(screen.getByRole('button', { name: `${label} wording shortcuts`, exact: true }));
  const drawer = screen.getByRole('dialog', { name: `${label} wording`, exact: true });
  expect(within(drawer).getAllByRole('textbox')).toHaveLength(1);
  await userEvent.clear(within(drawer).getByLabelText(`${label} wording preview`));
  await userEvent.type(within(drawer).getByLabelText(`${label} wording preview`), 'Reviewed field only');
  expect(changed).not.toHaveBeenCalled();
  await userEvent.click(within(drawer).getByRole('button', { name: 'Close', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: `${label} wording shortcuts`, exact: true }));
  expect(within(drawer).getByLabelText(`${label} wording preview`)).toHaveValue('Reviewed field only');
  await userEvent.click(within(drawer).getByRole('button', { name: 'Apply wording' }));
  for (const [name, title] of medicalFields) expect(screen.getByLabelText(title)).toHaveValue(name === key ? 'Reviewed field only' : findings[name]);
  expect(changed).toHaveBeenCalledOnce();
});

it('applies Unfit refusal wording to the refusal field alone', async () => {
  const findings = Object.fromEntries(medicalFields.map(([name]) => [name, `Saved ${name}`]));
  render(<PreemploymentFindings fields={medicalFields} findings={findings} editable fitness="Unfit" />);
  await userEvent.click(screen.getByRole('button', { name: 'Reason for certificate refusal wording shortcuts' }));
  const drawer = screen.getByRole('dialog', { name: 'Reason for certificate refusal wording' });
  await userEvent.click(within(drawer).getByRole('button', { name: 'Unfit wording' }));
  await userEvent.click(within(drawer).getByRole('button', { name: 'Apply wording' }));
  for (const [key, label] of medicalFields.filter(([name]) => name !== 'reason_for_certificate_refusal')) expect(screen.getByLabelText(label)).toHaveValue(findings[key]);
});

it('keeps General condition and Remarks drafts independent, without changing renewal assessment', async () => {
  const assessed = vi.fn();
  render(<RenewalExaminationFields findings={{ general_condition: 'Saved general', remarks: 'Saved remarks' }} onAssessmentChange={assessed} />);
  await userEvent.click(screen.getByRole('button', { name: 'General condition wording shortcuts' }));
  let drawer = screen.getByRole('dialog', { name: 'General condition wording' });
  await userEvent.type(within(drawer).getByLabelText('General condition wording preview'), ' draft');
  await userEvent.click(within(drawer).getByRole('button', { name: 'Close', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Remarks wording shortcuts' }));
  drawer = screen.getByRole('dialog', { name: 'Remarks wording' });
  expect(within(drawer).queryByLabelText('General condition wording preview')).not.toBeInTheDocument();
  expect(within(drawer).getByRole('button', { name: 'Unfit wording' })).toBeDisabled();
  await userEvent.type(within(drawer).getByLabelText('Remarks wording preview'), ' reviewed');
  await userEvent.click(within(drawer).getByRole('button', { name: 'Apply wording' }));
  expect(screen.getByLabelText('General condition')).toHaveValue('Saved general');
  expect(screen.getByLabelText('Remarks')).toHaveValue('Saved remarks reviewed');
  expect(assessed).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'General condition wording shortcuts' }));
  expect(screen.getByLabelText('General condition wording preview')).toHaveValue('Saved general draft');
});

it.each(['without_glasses_diagnosis', 'with_glasses_diagnosis'])('opens only the selected vision note: %s', async key => {
  const vision = Object.fromEntries(visionFields.map(([name]) => [name, name.includes('diagnosis') ? 'Saved ' + name : name.startsWith('far') ? '6/6' : name.startsWith('near') ? 'N6' : 'Normal']));
  render(<VisionFields vision={vision} />);
  screen.getByText('Vision notes').closest('details').open = true;
  const label = visionFields.find(([name]) => name === key)[1];
  await userEvent.click(screen.getByRole('button', { name: `${label} wording shortcuts` }));
  const drawer = screen.getByRole('dialog', { name: `${label} wording` });
  expect(within(drawer).getAllByRole('textbox')).toHaveLength(1);
  await userEvent.click(within(drawer).getByRole('button', { name: 'Use entered readings' }));
  await userEvent.click(within(drawer).getByRole('button', { name: 'Apply wording' }));
  const other = key === 'without_glasses_diagnosis' ? 'with_glasses_diagnosis' : 'without_glasses_diagnosis';
  expect(screen.getByLabelText(visionFields.find(([name]) => name === other)[1])).toHaveValue(vision[other]);
  expect(screen.getByLabelText(label).value).toContain('6/6');
});

it('preserves Pre-employment review approval while browsing and clears it only after applying', async () => {
  const record = { id: '1'.repeat(24), number: 1, version: 1, candidate: { name: 'DUMMY', designation: 'HELPER', age: 30, identification_marks: ['DUMMY'] }, date_of_examination: '2026-12-13', status: 'On-Going', vitals_status: 'Done', vision_status: 'Done', findings: Object.fromEntries(medicalFields.map(([key]) => [key, 'Saved ' + key])) };
  const api = { request: vi.fn(async path => path.startsWith('/doctors') ? { items: [{ id: '2'.repeat(24), name: 'DUMMY DOCTOR', regn_no: 'DUMMY' }], total: 1 } : path.includes('letterhead') ? { version: 0 } : record), post: vi.fn(async () => ({ matches: [], total: 0, match_key: 'd'.repeat(64) })) };
  render(<MedicalReportDialog api={api} session={{ user: { role: 'ADMIN' } }} target={{ id: record.id }} onClose={() => {}} />);
  const approval = await screen.findByRole('checkbox', { name: /reviewed and, where necessary/ });
  await userEvent.click(approval);
  await userEvent.click(screen.getByRole('button', { name: 'Presentation wording shortcuts' }));
  let drawer = screen.getByRole('dialog', { name: 'Presentation wording' });
  await userEvent.type(within(drawer).getByLabelText('Presentation wording preview'), ' draft');
  await userEvent.click(within(drawer).getByRole('button', { name: 'Close', exact: true }));
  expect(approval).toBeChecked();
  await userEvent.click(screen.getByRole('button', { name: 'Presentation wording shortcuts' }));
  drawer = screen.getByRole('dialog', { name: 'Presentation wording' });
  await userEvent.click(within(drawer).getByRole('button', { name: 'Apply wording' }));
  await waitFor(() => expect(approval).not.toBeChecked());
  expect(api.post.mock.calls.filter(([path]) => path.endsWith('/finalize'))).toHaveLength(0);
});

it('hides a panel with its retained workspace and preserves its pending field draft', async () => {
  const changed = vi.fn();
  const view = hidden => <div hidden={hidden}><FieldWording label="Test note" value="Saved" onChange={changed} /></div>;
  const { rerender } = render(view(false));
  await userEvent.click(screen.getByRole('button', { name: 'Test note wording shortcuts' }));
  const drawer = screen.getByRole('dialog', { name: 'Test note wording' });
  await userEvent.type(within(drawer).getByLabelText('Test note wording preview'), ' draft');
  rerender(view(true));
  await waitFor(() => expect(drawer).not.toBeVisible());
  rerender(view(false));
  await userEvent.click(screen.getByRole('button', { name: 'Test note wording shortcuts' }));
  expect(within(drawer).getByLabelText('Test note wording preview')).toHaveValue('Saved draft');
  expect(changed).not.toHaveBeenCalled();
});

it('keeps finalized Pre-employment reports read only without wording actions', async () => {
  const row = { id: '1'.repeat(24), number: 1, candidate: { name: 'DUMMY', age: 30 }, status: 'Declared Fit', vitals_status: 'Done', vision_status: 'Done', findings: Object.fromEntries(medicalFields.map(([key]) => [key, 'Saved ' + key])) };
  const api = { request: vi.fn(async path => path.startsWith('/doctors') ? { items: [], total: 0 } : row) };
  render(<MedicalReportDialog api={api} session={{ user: { role: 'ADMIN' } }} target={{ id: row.id }} onClose={() => {}} />);
  expect(await screen.findByLabelText('Presentation')).toBeDisabled();
  expect(screen.queryByRole('button', { name: /wording shortcuts/ })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Presentation')).toHaveValue('Saved presentation');
});
