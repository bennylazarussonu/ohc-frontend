import { act, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { PreEmploymentPage, nextExaminationStep } from '../src/preemployment.jsx';

const worker = { id: '1'.repeat(24), number: 7, version: 1, name: 'DUMMY WORKER', employee_id: 'DUMMY-7', fathers_name: 'DUMMY FATHER', dob: '1990-01-01', gender: 'MALE', designation: 'WELDER', identification_marks: ['DUMMY MARK'], identification_body_marks: [], phone_no: '9999900000', aadhar_no: '012345678901', contractor_name: 'DUMMY AGENCY' };
const initial = { id: '2'.repeat(24), number: 17, version: 1, candidate: worker, source_worker_id: worker.id, status: 'On-Going', vitals_status: 'Not Done', vision_status: 'Not Done', blood_status: 'Not Done', date_of_examination: '2026-12-13', vitals: null, vision: null };
const session = { user: { id: '3'.repeat(24), role: 'ADMIN' }, organisation: { id: '4'.repeat(24), name: 'DUMMY OHC' } };
const clone = value => JSON.parse(JSON.stringify(value));
beforeEach(() => window.history.replaceState({}, '', '/?view=pre-emp&tab=entry'));

function apiFor(start = initial) {
  let row = clone(start);
  const api = { request: vi.fn(async path => {
    if (path === `/preemployment/${row.id}`) return clone(row);
    if (path.startsWith('/doctors')) return { items: [{ id: '5'.repeat(24), user_id: session.user.id, name: 'DUMMY DOCTOR', available: true, qualification: 'MBBS', regn_no: 'DUMMY' }], total: 1 };
    if (path.includes('/measurements')) return { worker_id: worker.id, today: '2026-12-13', current: [] };
    if (path.includes('letterhead')) return { version: 0, image_data_url: null };
    return { items: [], total: 0 };
  }), post: vi.fn(async (path, body) => {
    if (path === '/workers/search') return { items: [worker], total: 1, page: 1, page_size: 10 };
    if (path === '/workers/duplicate-check') return { matches: [], total: 0, blocked: false, match_key: 'd'.repeat(64) };
    if (path === '/preemployment/search') return { items: [], total: 0 };
    if (path === '/preemployment') return clone(row);
    for (const station of ['vitals','vision']) if (path === `/preemployment/${row.id}/${station}`) { row = { ...row, [station]: body, [station + '_status']: 'Done', version: row.version + 1 }; return clone(row); }
    throw Error('Unexpected write: ' + path);
  }) };
  return api;
}

async function start(api) {
  render(<PreEmploymentPage api={api} session={session} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Select worker 7', exact: true }));
  await userEvent.click(within(screen.getByRole('group', { name: 'Candidate identity' }).closest('form')).getByRole('button', { name: 'Start examination', exact: true }));
}

it('follows the returned examination from registration through Vitals and Vision to Doctor review even when the queue is empty', async () => {
  const api = apiFor(); await start(api);
  let dialog = await screen.findByRole('dialog', { name: 'Vitals', exact: true });
  expect(dialog).toHaveClass('preemp-fullscreen');
  expect(dialog.querySelector('.form-dialog-footer button[type="submit"]').form).toBe(dialog.querySelector('form'));
  expect(window.location.search).toContain('examination=' + initial.id);
  expect(screen.getByRole('region', { name: 'Current worker examination' })).toHaveTextContent(worker.name);
  const readings = [['Temperature (°F)','98.6'],['Height (cm)','170'],['Weight (kg)','70'],['Pulse (beats/min)','72'],['Systolic BP (mmHg)','120'],['Diastolic BP (mmHg)','80'],['Respiratory rate (/min)','16'],['SpO₂ (%)','98']];
  for (const [label, value] of readings) await userEvent.type(await within(dialog).findByLabelText(label), value);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save Vitals & continue' }));
  dialog = await screen.findByRole('dialog', { name: 'Vision', exact: true });
  expect(dialog).toHaveClass('preemp-fullscreen');
  await userEvent.click(await within(dialog).findByRole('button', { name: 'Tested without glasses: normal vision' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save Vision & continue' }));
  dialog = await screen.findByRole('dialog', { name: 'Medical report', exact: true });
  expect(dialog).toHaveClass('preemp-fullscreen');
  expect(dialog.querySelector('.preemp-screen-context')).toHaveTextContent(worker.name);
  expect(api.post.mock.calls.filter(([path]) => path === '/preemployment')).toHaveLength(1);
  expect(api.post.mock.calls.some(([path]) => path.endsWith('/finalize'))).toBe(false);
});

it('resumes an existing ready examination in Doctor review rather than the pending list', async () => {
  const api = apiFor({ ...initial, vitals_status: 'Done', vision_status: 'Done' });
  await start(api);
  expect(await screen.findByRole('dialog', { name: 'Medical report', exact: true })).toBeVisible();
  expect(screen.queryByRole('dialog', { name: 'Vitals', exact: true })).not.toBeInTheDocument();
  expect(api.post.mock.calls.filter(([path]) => path === '/preemployment')).toHaveLength(1);
});

it('reloads the selected examination directly without creating another one and allows returning to worker selection', async () => {
  window.history.replaceState({}, '', `/?view=pre-emp&tab=entry&examination=${initial.id}`);
  const api = apiFor(); render(<PreEmploymentPage api={api} session={session} />);
  const panel = await screen.findByRole('region', { name: 'Current worker examination' });
  await waitFor(() => expect(within(panel).getByRole('button', { name: 'Continue to Vitals' })).toBeEnabled());
  expect(api.post.mock.calls.some(([path]) => path === '/preemployment')).toBe(false);
  await userEvent.click(within(panel).getByRole('button', { name: 'Choose another worker' }));
  expect(await screen.findByRole('button', { name: 'Select worker 7' })).toBeVisible();
  expect(window.location.search).not.toContain('examination=');
});

it('keeps the worker and entered measurements when saving fails; Back returns to a resumable examination', async () => {
  const api = apiFor(), original = api.post.getMockImplementation();
  api.post.mockImplementation((path, body) => path.endsWith('/vitals') ? Promise.reject(Error('Changed elsewhere. Please review.')) : original(path, body));
  await start(api);
  const dialog = await screen.findByRole('dialog', { name: 'Vitals', exact: true });
  for (const [label,value] of [['Temperature (°F)','98.6'],['Height (cm)','170'],['Weight (kg)','70'],['Pulse (beats/min)','72'],['Systolic BP (mmHg)','120'],['Diastolic BP (mmHg)','80'],['Respiratory rate (/min)','16'],['SpO₂ (%)','98']]) await userEvent.type(await within(dialog).findByLabelText(label),value);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save Vitals & continue' }));
  expect(await within(dialog).findByText('Changed elsewhere. Please review.')).toBeVisible();
  expect(within(dialog).getByLabelText('Height (cm)')).toHaveValue(170);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Back to examination' }));
  expect(screen.getByRole('region', { name: 'Current worker examination' })).toHaveTextContent(worker.name);
  expect(screen.getByRole('button', { name: 'Continue to Vitals' })).toBeEnabled();
  await userEvent.click(screen.getByRole('button', { name: 'Continue to Vitals' }));
  expect(within(await screen.findByRole('dialog', { name: 'Vitals', exact: true })).getByLabelText('Height (cm)')).toHaveValue(170);
});

it('selects only the next incomplete step and never treats cancellation as a completed examination', () => {
  expect(nextExaminationStep(initial)).toBe('vitals');
  expect(nextExaminationStep({ ...initial, vitals_status: 'Done' })).toBe('vision');
  expect(nextExaminationStep({ ...initial, vitals_status: 'Done', vision_status: 'Done' })).toBe('report');
  expect(nextExaminationStep({ ...initial, status: 'Cancelled' })).toBe(null);
  expect(nextExaminationStep({ ...initial, status: 'Declared Fit' })).toBe(null);
});

it('keeps a visible resume action while browsing other tabs and returns to the same examination', async () => {
  window.history.replaceState({}, '', `/?view=pre-emp&tab=entry&examination=${initial.id}`);
  const api = apiFor(); render(<PreEmploymentPage api={api} session={session} />);
  await screen.findByRole('region', { name: 'Current worker examination' });
  await userEvent.click(screen.getByRole('button', { name: 'Examination parameters', exact: true }));
  expect(screen.getByText('Current examination is open')).toBeVisible();
  expect(window.location.search).toContain(initial.id);
  await userEvent.click(screen.getByRole('button', { name: 'Resume examination' }));
  expect(screen.getByRole('region', { name: 'Current worker examination' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'All examinations', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/preemployment/search', expect.objectContaining({ tab: 'all' })));
  expect(window.location.search).toContain('stage=all');
  expect(screen.getByRole('button', { name: 'Resume examination' })).toBeVisible();
  expect(api.post.mock.calls.some(([path]) => path === '/preemployment')).toBe(false);
});

it('reloads a changed examination without losing typed readings and requires review before saving the new version', async () => {
  const api = apiFor(), originalPost = api.post.getMockImplementation(), originalGet = api.request.getMockImplementation();
  let failed = false;
  api.post.mockImplementation((path,body) => { if(path.endsWith('/vitals') && !failed){failed=true;return Promise.reject(Error('Examination changed.'));}return originalPost(path,body); });
  await start(api);
  const dialog = await screen.findByRole('dialog', { name: 'Vitals', exact: true });
  for (const [label,value] of [['Temperature (°F)','98.6'],['Height (cm)','170'],['Weight (kg)','70'],['Pulse (beats/min)','72'],['Systolic BP (mmHg)','120'],['Diastolic BP (mmHg)','80'],['Respiratory rate (/min)','16'],['SpO₂ (%)','98']]) await userEvent.type(await within(dialog).findByLabelText(label),value);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save Vitals & continue' }));
  await within(dialog).findByText('Examination changed.');
  api.request.mockImplementation(path => path===`/preemployment/${initial.id}` ? Promise.resolve({ ...clone(initial), version:2, vitals_status:'Done', vitals:{height:175} }) : originalGet(path));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Reload saved results' }));
  await waitFor(() => expect(within(dialog).getByLabelText('Height (cm)')).toBeEnabled());
  expect(within(dialog).getByLabelText('Height (cm)')).toHaveValue(170);
  expect(dialog.querySelector('.preemp-reloaded-results')).toHaveTextContent('175');
  await userEvent.click(within(dialog).getByRole('checkbox', { name: 'I have compared my entries with the latest saved results.' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save Vitals & continue' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/preemployment/${initial.id}/vitals`, expect.objectContaining({version:2,height:170})));
});

it('retains the examination and its station draft when leaving the module and returning', async () => {
  const api = apiFor();
  const view = render(<PreEmploymentPage api={api} session={session} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Select worker 7' }));
  await userEvent.click(within(screen.getByRole('group', { name: 'Candidate identity' }).closest('form')).getByRole('button', { name: 'Start examination', exact: true }));
  const dialog = await screen.findByRole('dialog', { name: 'Vitals', exact: true });
  await userEvent.type(await within(dialog).findByLabelText('Height (cm)'), '171');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Back to examination' }));
  view.rerender(<PreEmploymentPage api={api} session={session} active={false} />);
  act(() => { window.history.pushState({}, '', '/?view=opd'); window.dispatchEvent(new PopStateEvent('popstate')); });
  act(() => { window.history.pushState({}, '', '/?view=pre-emp'); window.dispatchEvent(new PopStateEvent('popstate')); });
  view.rerender(<PreEmploymentPage api={api} session={session} active />);
  await waitFor(() => expect(window.location.search).toContain('examination=' + initial.id));
  await userEvent.click(screen.getByRole('button', { name: 'Continue to Vitals' }));
  expect(within(await screen.findByRole('dialog', { name: 'Vitals', exact: true })).getByLabelText('Height (cm)')).toHaveValue(171);
  expect(api.post.mock.calls.filter(([path]) => path === '/preemployment')).toHaveLength(1);
});

it('leaves the Examination parameters queue and its station dialog unchanged', async () => {
  window.history.replaceState({}, '', '/?view=pre-emp&tab=exam');
  const api=apiFor(), original=api.post.getMockImplementation();
  api.post.mockImplementation((path,body)=>path==='/preemployment/search'?Promise.resolve({items:[initial],total:1}):original(path,body));
  render(<PreEmploymentPage api={api} session={session} />);
  await userEvent.click(await screen.findByRole('button',{name:'Vitals: Not Done',exact:true}));
  const dialog=await screen.findByRole('dialog',{name:'Vitals',exact:true});
  expect(dialog).not.toHaveClass('preemp-fullscreen');
  expect(await within(dialog).findByRole('button',{name:'Save Vitals',exact:true})).toBeVisible();
  expect(dialog.querySelector(':scope > form')).not.toBeNull();
});
