import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { WordingProvider, useWording } from '../src/wording-context.jsx';
import { wordingDefaults, documentWording, renderWording } from '../src/wording-library.js';
import { TemplateWordingSettings } from '../src/template-wording-settings.jsx';
import { TemplateNoteField } from '../src/template-note-field.jsx';
import { PreemploymentFindings } from '../src/preemployment-findings.jsx';
import { settingsSections } from '../src/settings-navigation.js';
import { randomNormalRenewalFindings } from '../src/clinical-prefill.js';

const session = id => ({ user: { id: 'dummy', name: 'Dummy Doctor', role: 'DOCTOR' }, organisation: { id, name: `Organisation ${id}`, modules: ['ohc', 'pharmacy'] } });
const state = (id, values = {}) => ({ organisation_id: id, version: 0, overrides: Object.keys(values), values: { ...wordingDefaults, ...values } });
const Shell = ({ id = 'a', api, children }) => <WordingProvider key={id} api={api} session={session(id)}>{children}</WordingProvider>;

it('edits, previews, saves and restores one organisation wording without a tenant id in the request', async () => {
  let saved = state('a');
  const api = { request: vi.fn(async () => saved), post: vi.fn(async (_path, data) => {
    saved = { ...saved, version: saved.version + 1, values: { ...saved.values, [data.key]: data.text ?? wordingDefaults[data.key] }, overrides: data.text === null ? [] : [data.key] };
    return saved;
  }) };
  render(<Shell api={api}><TemplateWordingSettings api={api} session={session('a')} /></Shell>);
  await userEvent.selectOptions(await screen.findByLabelText('Module'), 'ID Renewal');
  await userEvent.clear(screen.getByLabelText('Wording'));
  await userEvent.type(screen.getByLabelText('Wording'), 'Reviewed by our organisation');
  expect(screen.getByRole('region', { name: 'Wording preview' })).toHaveTextContent('Reviewed by our organisation');
  await userEvent.click(screen.getByRole('button', { name: 'Save wording' }));
  await screen.findByText('Saved for Organisation a.');
  expect(api.post).toHaveBeenCalledWith('/wording-templates', { key: 'renewal.remarks', text: 'Reviewed by our organisation', version: 0 });
  await userEvent.click(screen.getByRole('button', { name: 'Use standard wording' }));
  await userEvent.click(screen.getByRole('button', { name: 'Save wording' }));
  await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/wording-templates', { key: 'renewal.remarks', text: null, version: 1 }));
});

it('keeps typed edits visible when the server reports a conflict', async () => {
  const api = { request: vi.fn(async () => state('a')), post: vi.fn(async () => { throw Error('Wording changed. Reload and review.'); }) };
  render(<Shell api={api}><TemplateWordingSettings api={api} session={session('a')} /></Shell>);
  const field = await screen.findByLabelText('Wording');
  await userEvent.clear(field); await userEvent.type(field, 'My unsaved clinical wording');
  await userEvent.click(screen.getByRole('button', { name: 'Save wording' }));
  await screen.findByText('Wording changed. Reload and review.');
  expect(field).toHaveValue('My unsaved clinical wording');
  expect(screen.queryByText('Saved for Organisation a.')).not.toBeInTheDocument();
});

it('prevents deleting required placeholders and renders plain text without nested substitution', async () => {
  const api = { request: vi.fn(async () => state('a')) };
  render(<Shell api={api}><TemplateWordingSettings api={api} session={session('a')} /></Shell>);
  await userEvent.selectOptions(await screen.findByLabelText('Module'), 'Vision & identification');
  await userEvent.clear(screen.getByLabelText('Wording')); await userEvent.type(screen.getByLabelText('Wording'), 'Normal vision');
  expect(screen.getByRole('button', { name: 'Save wording' })).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('{distance_right}');
  expect(renderWording('Hello {worker}', { worker: '{date}<script>' })).toBe('Hello {date}<script>');
});

it('isolates organisation switches including an old response arriving late', async () => {
  let resolveOld;
  const apiA = { request: () => new Promise(resolve => { resolveOld = resolve; }) };
  const apiB = { request: async () => state('b', { 'renewal.remarks': 'B only wording' }) };
  function Read() { return <p>{useWording().text('renewal.remarks')}</p>; }
  const view = render(<Shell id="a" api={apiA}><Read /></Shell>);
  await waitFor(() => expect(resolveOld).toBeDefined());
  view.rerender(<Shell id="b" api={apiB}><Read /></Shell>);
  await screen.findByText('B only wording');
  resolveOld(state('a', { 'renewal.remarks': 'A private wording' }));
  await waitFor(() => expect(screen.queryByText('A private wording')).not.toBeInTheDocument());
});

it('preserves saved and typed findings across a background refresh', async () => {
  let saved = state('a', { 'preemployment.normal.presentation': 'A template' });
  const api = { request: async () => saved };
  function Refresh() { const wording = useWording(); return <button onClick={() => wording.adopt(state('a', { 'preemployment.normal.presentation': 'Changed later' }))}>Refresh wording</button>; }
  render(<Shell api={api}><Refresh /><PreemploymentFindings fields={[["presentation", "Presentation"]]} findings={{ presentation: 'Saved patient note' }} editable fitness="" prefillNormal /></Shell>);
  const field = await screen.findByLabelText('Presentation');
  expect(field).toHaveValue('Saved patient note');
  await userEvent.type(field, ' corrected');
  await userEvent.click(screen.getByRole('button', { name: 'Refresh wording' }));
  expect(field).toHaveValue('Saved patient note corrected');
});

it('keeps legacy report wording and makes shared editing visible only for Administrators and Doctors', () => {
  expect(documentWording({}, 'report.opd.title')).toBe('Medical examination notes cum referral slip');
  expect(documentWording({ document_wording: { 'report.opd.title': 'Saved title' } }, 'report.opd.title')).toBe('Saved title');
  for (const role of ['ADMIN', 'DOCTOR', 'EMPLOYEE']) {
    const items = settingsSections({ audience: 'organisation', role }).flatMap(group => group.items).map(item => item[0]);
    expect(items.includes('template-wording')).toBe(role !== 'EMPLOYEE');
  }
});

it('uses the selected organisation wording in generated renewal drafts', () => {
  expect(randomNormalRenewalFindings({}, 'Tenant general condition').general_condition).toBe('Tenant general condition');
});

it('offers configured notes explicitly without replacing saved text', async () => {
  const api = { request: async () => state('a', { 'opd.further_advice': 'Organisation advice' }) };
  render(<Shell api={api}><TemplateNoteField template="opd.further_advice" label="Advice" defaultValue="Saved advice" /></Shell>);
  expect(await screen.findByLabelText('Advice')).toHaveValue('Saved advice');
  await userEvent.click(screen.getByRole('button', { name: 'Advice wording shortcuts' }));
  expect(screen.getByRole('button', { name: 'Use organisation wording' })).toBeVisible();
});
