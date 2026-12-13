import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import source from '../../../backend/app/frequent_wordings.json';
import { frequentOptions } from '../src/frequent-wording-library.js';
import { FieldWording } from '../src/field-wording.jsx';
import { PreemploymentFindings } from '../src/preemployment-findings.jsx';
import { WordingProvider } from '../src/wording-context.jsx';
import { OPDWordingDrawer } from '../src/opd-wording-drawer.jsx';
import { useState } from 'react';
import { RenewalExaminationFields } from '../src/renewal-examination-fields.jsx';

const owner = Object.keys(source.organisations)[0];
const library = { source_export: source.source_export, groups: source.organisations[owner] };
const session = id => ({ organisation: { id }, user: { role: 'ADMIN', must_change_password: false } });
const api = id => ({ request: vi.fn(async () => ({ organisation_id: id, values: {}, frequent_wordings: id === owner ? library : { groups: {} } })) });
const Shell = ({ id = owner, children }) => <WordingProvider key={id} session={session(id)} api={api(id)}>{children}</WordingProvider>;

it('ranks all published groups by usage and never pads to ten', () => {
  for (const group of Object.values(library.groups)) {
    expect(group.options.length).toBeLessThanOrEqual(10);
    expect(group.options.map(o => o.count)).toEqual(group.options.map(o => o.count).sort((a, b) => b - a));
  }
  expect(library.groups['renewal.general_condition'].options).toEqual([
    { text: 'FAIR', count: 2238 }, { text: 'FIT', count: 14 }, { text: 'OK', count: 6 }, { text: 'GOOD', count: 2 },
  ]);
  expect(library.groups['opd.diagnosis'].options[0]).toEqual({ text: 'PYREXIA FOR EVALUATION', count: 69 });
  expect(library.groups['preemployment.unfit.reason_for_certificate_refusal'].options).toEqual([]);
  expect(library.groups['preemployment.fit.physical_examination'].options).toHaveLength(1);
});

it('resolves certificates using current patient details and hides incomplete certificates', () => {
  expect(frequentOptions(library, 'preemployment.fit.physical_fitness')).toEqual([]);
  const options = frequentOptions(library, 'preemployment.fit.physical_fitness', { variables: { worker_name: 'CURRENT WORKER', fathers_name: 'CURRENT FATHER', residence: 'CURRENT ADDRESS', age: 37 } });
  expect(options.length).toBeGreaterThan(0);
  expect(options[0].text).toContain('CURRENT WORKER');
  expect(options[0].text).not.toMatch(/\{\w+\}|\[NAME\]|\[AGE\]/);
});

it('shows vision wording only when its source readings match current readings', () => {
  const key = 'renewal.without_glasses_diagnosis', option = library.groups[key].options[0];
  expect(frequentOptions(library, key, { readings: option.reading_patterns[0] }).length).toBeGreaterThan(0);
  expect(frequentOptions(library, key, { readings: ['6/90', '6/90', 'N99', 'N99'] })).toEqual([]);
  expect(frequentOptions(library, key)).toEqual([]);
});

it('stages the most frequent choice without changing a saved note until Apply', async () => {
  const changed = vi.fn();
  render(<Shell><FieldWording label="General condition" wordingKey="renewal.general_condition" value="Saved note" onChange={changed} /></Shell>);
  await userEvent.click(await screen.findByRole('button', { name: 'General condition wording shortcuts' }));
  const panel = screen.getByRole('dialog', { name: 'General condition wording' });
  expect(within(panel).getAllByRole('listitem')).toHaveLength(4);
  await userEvent.click(within(panel).getByRole('button', { name: /FAIR 2,238 uses/ }));
  expect(within(panel).getByLabelText('General condition wording preview')).toHaveValue('FAIR');
  expect(changed).not.toHaveBeenCalled();
  await userEvent.click(within(panel).getByRole('button', { name: 'Apply wording' }));
  expect(changed).toHaveBeenCalledExactlyOnceWith('FAIR');
});

it('never exposes source organisation suggestions after switching organisation', async () => {
  const field = <FieldWording label="Remarks" wordingKey="renewal.remarks" value="Saved" onChange={() => {}} />;
  const view = render(<Shell>{field}</Shell>);
  await userEvent.click(await screen.findByRole('button', { name: 'Remarks wording shortcuts' }));
  expect(screen.getByRole('region', { name: 'Most used wording' })).toBeVisible();
  view.rerender(<Shell id="another-organisation">{field}</Shell>);
  await userEvent.click(await screen.findByRole('button', { name: 'Remarks wording shortcuts' }));
  expect(screen.queryByRole('region', { name: 'Most used wording' })).not.toBeInTheDocument();
});

it.each(['Fit', 'Unfit'])('uses only the %s cohort and clears an applied conflicting outcome on a fitness change', async fitness => {
  function Form() {
    const [outcome, setOutcome] = useState(fitness);
    return <><button onClick={() => setOutcome(fitness === 'Fit' ? 'Unfit' : 'Fit')}>Change outcome</button><PreemploymentFindings fields={[["final_recommendation", "Final recommendation"]]} editable fitness={outcome} findings={{ final_recommendation: 'Saved note' }} /></>;
  }
  render(<Shell><Form /></Shell>);
  await userEvent.click(await screen.findByRole('button', { name: 'Final recommendation wording shortcuts' }));
  const panel = screen.getByRole('dialog', { name: 'Final recommendation wording' });
  expect(within(panel).getByText(`${fitness} records · Source: 2026-11-20`)).toBeVisible();
  const top = library.groups[`preemployment.${fitness.toLowerCase()}.final_recommendation`].options[0];
  await userEvent.click(within(panel).getByRole('button', { name: `${top.text} ${top.count.toLocaleString()} uses`, exact: true }));
  await userEvent.click(within(panel).getByRole('button', { name: 'Apply wording' }));
  expect(screen.getByLabelText('Final recommendation')).toHaveValue(top.text);
  await userEvent.click(screen.getByRole('button', { name: 'Change outcome' }));
  await waitFor(() => expect(screen.getByLabelText('Final recommendation')).toHaveValue(''));
});

it.each(['complaint', 'diagnosis'])('keeps %s suggestions inside its own OPD panel', async field => {
  const apply = vi.fn();
  render(<Shell><OPDWordingDrawer id="test" field={field} api={{ request: async () => ({}) }} session={session(owner)} value="Saved" open onClose={() => {}} onApply={apply} /></Shell>);
  const panel = await screen.findByRole('dialog');
  const top = library.groups[field === 'complaint' ? 'opd.presenting_complaint' : 'opd.diagnosis'].options[0];
  await userEvent.click(within(panel).getByRole('button', { name: `${top.text} ${top.count.toLocaleString()} uses`, exact: true }));
  expect(within(panel).getByLabelText(`${field === 'complaint' ? 'Complaint' : 'Diagnosis'} wording preview`)).toHaveValue(top.text);
  expect(apply).not.toHaveBeenCalled();
  await userEvent.click(within(panel).getByRole('button', { name: 'Apply wording' }));
  expect(apply).toHaveBeenCalledExactlyOnceWith(top.text);
});

it('preserves a custom panel note when the doctor changes the fitness decision', async () => {
  function Form() {
    const [fitness, setFitness] = useState('Fit');
    return <><button onClick={() => setFitness('Unfit')}>Change outcome</button><PreemploymentFindings fields={[["clinical_impression", "Clinical impression"]]} editable fitness={fitness} findings={{ clinical_impression: 'Saved' }} /></>;
  }
  render(<Shell><Form /></Shell>);
  await userEvent.click(await screen.findByRole('button', { name: 'Clinical impression wording shortcuts' }));
  const panel = screen.getByRole('dialog', { name: 'Clinical impression wording' });
  const preview = within(panel).getByLabelText('Clinical impression wording preview');
  await userEvent.clear(preview); await userEvent.type(preview, 'Doctor edited finding');
  await userEvent.click(within(panel).getByRole('button', { name: 'Apply wording' }));
  await userEvent.click(screen.getByRole('button', { name: 'Change outcome' }));
  expect(screen.getByLabelText('Clinical impression')).toHaveValue('Doctor edited finding');
});

it('hides Fit phrases for a deferred renewal and clears only an unchanged selected Fit phrase', async () => {
  render(<Shell><RenewalExaminationFields findings={{ remarks: 'Saved', general_condition: 'Saved condition' }} onAssessmentChange={() => {}} /></Shell>);
  await userEvent.click(await screen.findByRole('button', { name: 'Remarks wording shortcuts' }));
  let panel = screen.getByRole('dialog', { name: 'Remarks wording' });
  await userEvent.click(within(panel).getByRole('button', { name: 'FIT 1 use', exact: true }));
  await userEvent.click(within(panel).getByRole('button', { name: 'Apply wording' }));
  expect(screen.getByLabelText('Remarks')).toHaveValue('FIT');
  await userEvent.selectOptions(screen.getByLabelText('Renewal assessment'), 'Unfit');
  expect(screen.getByLabelText('Remarks')).toHaveValue('');
  await userEvent.click(screen.getByRole('button', { name: 'Remarks wording shortcuts' }));
  panel = screen.getByRole('dialog', { name: 'Remarks wording' });
  expect(within(panel).getAllByRole('listitem')).toHaveLength(1);
  expect(within(panel).getByRole('button', { name: 'OK 389 uses', exact: true })).toBeVisible();
});
