import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { VisionFields } from '../src/clinical-examination-fields.jsx';
import { RenewalsPage, VisionDialog } from '../src/renewals.jsx';
import { RenewalExaminationFields } from '../src/renewal-examination-fields.jsx';

const normal = { far_right_wo: '6/6', far_left_wo: '6/6', near_right_wo: 'N6', near_left_wo: 'N6', color_perception: 'Normal' };
const labels = { far_right_wo: 'Distance right without glasses', far_left_wo: 'Distance left without glasses', near_right_wo: 'Near right without glasses', near_left_wo: 'Near left without glasses', color_perception: 'Colour perception' };

it('leaves results blank until the clinician explicitly uses the normal shortcut', async () => {
  render(<VisionFields />);
  for (const label of Object.values(labels)) expect(screen.getByLabelText(label)).toHaveValue('');
  await userEvent.click(screen.getByRole('button', { name: 'Tested without glasses: normal vision' }));
  for (const [key, value] of Object.entries(normal)) expect(screen.getByLabelText(labels[key])).toHaveValue(value);
  expect(screen.getByLabelText('Distance right with glasses')).toHaveValue('');
  expect(screen.getByLabelText('Without glasses diagnosis')).toHaveValue('');
});

it('requires confirmation before replacing a different reading and supports keeping it', async () => {
  render(<VisionFields vision={{ ...normal, far_left_wo: '6/12', color_perception: 'Defective' }} />);
  await userEvent.click(screen.getByRole('button', { name: 'Tested without glasses: normal vision' }));
  expect(screen.getByLabelText('Distance left without glasses')).toHaveValue('6/12');
  expect(screen.getByLabelText('Colour perception')).toHaveValue('Defective');
  await userEvent.click(screen.getByRole('button', { name: 'Keep current results' }));
  expect(screen.getByLabelText('Distance left without glasses')).toHaveValue('6/12');
  await userEvent.click(screen.getByRole('button', { name: 'Tested without glasses: normal vision' }));
  await userEvent.click(screen.getByRole('button', { name: 'Replace results' }));
  expect(screen.getByLabelText('Distance left without glasses')).toHaveValue('6/6');
  expect(screen.getByLabelText('Colour perception')).toHaveValue('Normal');
});

it('fills corrected vision independently and preserves notes and uncorrected readings', async () => {
  render(<VisionFields vision={{ ...normal, far_left_wo: '6/12', with_glasses_diagnosis: 'Saved note' }} />);
  await userEvent.click(screen.getByText('With glasses · if tested'));
  await userEvent.click(screen.getByRole('button', { name: 'Tested with glasses: normal vision' }));
  for (const label of ['Distance right with glasses', 'Distance left with glasses']) expect(screen.getByLabelText(label)).toHaveValue('6/6');
  for (const label of ['Near right with glasses', 'Near left with glasses']) expect(screen.getByLabelText(label)).toHaveValue('N6');
  expect(screen.getByLabelText('Distance left without glasses')).toHaveValue('6/12');
  expect(screen.getByLabelText('With glasses diagnosis')).toHaveValue('Saved note');
});

it('keeps a different corrected reading until replacement is confirmed', async () => {
  render(<VisionFields vision={{ ...normal, far_right_w: '6/9', near_left_w: 'N8' }} />);
  await userEvent.click(screen.getByRole('button', { name: 'Tested with glasses: normal vision' }));
  expect(screen.getByLabelText('Distance right with glasses')).toHaveValue('6/9');
  await userEvent.click(screen.getByRole('button', { name: 'Replace results' }));
  expect(screen.getByLabelText('Near left with glasses')).toHaveValue('N6');
});

it('does not save the vision draft until Save Vision is clicked', async () => {
  const saved = vi.fn();
  render(<VisionDialog onSaved={saved} onClose={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: 'Tested without glasses: normal vision' }));
  expect(saved).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Save Vision', exact: true }));
  expect(saved).toHaveBeenCalledOnce();
  expect(saved.mock.calls[0][0]).toMatchObject(normal);
});

it('gives Vision a separate visible section with current readings and a review status', () => {
  render(<RenewalExaminationFields vision={normal} visionReviewed={false} visionActions={<button>Review vision</button>} />);
  const section = screen.getByRole('region', { name: 'Vision examination' });
  expect(section.querySelector('.renewal-observations')).toBeNull();
  expect(section.closest('.renewal-observations')).toBeNull();
  expect(within(section).getByText('Review required')).toBeVisible();
  expect(within(section).getByRole('table', { name: 'Current vision readings' })).toBeVisible();
  expect(within(section).getByRole('button', { name: 'Review vision' })).toBeVisible();
});

it('shows pending when vision is absent and reviewed only after current entry review', () => {
  const view = render(<RenewalExaminationFields vision={null} />);
  expect(within(screen.getByRole('region', { name: 'Vision examination' })).getByText('Pending')).toBeVisible();
  view.rerender(<RenewalExaminationFields vision={normal} visionReviewed />);
  expect(within(screen.getByRole('region', { name: 'Vision examination' })).getByText('Reviewed')).toBeVisible();
});

it('starts an ordinary renewal without generated vision readings', async () => {
  const worker = { id: '1'.repeat(24), version: 1, name: 'DUMMY WORKER', id_status: 'Expired' };
  const history = { worker, latest: null, today: '2026-12-13', eligibility: { allowed: true } };
  const api = { request: vi.fn(async path => path.includes('/latest') ? history : { version: 0, image_data_url: null }), post: vi.fn() };
  const session = { user: { role: 'ADMIN', name: 'DUMMY ADMIN' }, organisation: { id: 'a', name: 'DUMMY OHC' }, permissions: ['workers:read', 'renewals:read', 'renewals:create'], access: { configured: true, permissions: ['workers:read', 'renewals:read', 'renewals:create'] } };
  render(<RenewalsPage api={api} session={session} initialWorkerId={worker.id} />);
  const vision = await screen.findByRole('region', { name: 'Vision examination' });
  expect(within(vision).getByText('Pending')).toBeVisible();
  await userEvent.click(within(vision).getByRole('button', { name: 'Enter vision' }));
  expect(screen.getByLabelText('Distance right without glasses')).toHaveValue('');
  expect(api.post).not.toHaveBeenCalled();
});
