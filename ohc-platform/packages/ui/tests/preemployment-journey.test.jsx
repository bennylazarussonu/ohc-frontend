import { act, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { PreEmploymentPage, nextExaminationStep } from '../src/preemployment.jsx';

const worker = { id: '1'.repeat(24), number: 7, version: 1, name: 'DUMMY WORKER', employee_id: 'DUMMY-7', fathers_name: 'DUMMY FATHER', dob: '1990-01-01', gender: 'MALE', designation: 'WELDER', identification_marks: ['DUMMY MARK'], identification_body_marks: [], phone_no: '9999900000', aadhar_no: '012345678901', contractor_name: 'DUMMY AGENCY' };
const initial = { id: '2'.repeat(24), number: 17, version: 1, candidate: worker, source_worker_id: worker.id, status: 'On-Going', vitals_status: 'Not Done', vision_status: 'Not Done', blood_status: 'Not Done', date_of_examination: '2026-12-13', vitals: null, vision: null };
const session = { user: { id: '3'.repeat(24), role: 'ADMIN' }, organisation: { id: '4'.repeat(24), name: 'DUMMY OHC' } };
const clone = value => JSON.parse(JSON.stringify(value));
beforeEach(() => { window.scrollTo = vi.fn(); window.history.replaceState({}, '', '/?view=pre-emp&tab=entry'); });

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
    if (path === `/preemployment/${row.id}/examination`) { row = { ...row, vitals: body.vitals, vision: body.vision, vitals_status: 'Done', vision_status: 'Done', version: row.version + 1 }; return clone(row); }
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

const readings = [['Temperature (°F)','98.6'],['Height (cm)','170'],['Weight (kg)','70'],['Pulse (beats/min)','72'],['Systolic BP (mmHg)','120'],['Diastolic BP (mmHg)','80'],['Respiratory rate (/min)','16'],['SpO₂ (%)','98']];
async function fillExamination() {
 const form=await screen.findByRole('form',{name:'Vitals and Vision'});
 await waitFor(()=>expect(within(form).getByLabelText('Height (cm)')).toBeEnabled());
 for(const[label,value]of readings)await userEvent.type(within(form).getByLabelText(label),value);
 await userEvent.click(within(form).getByRole('button',{name:'Tested without glasses: normal vision'}));
 await userEvent.click(within(form).getByRole('checkbox',{name:'I have reviewed the Vitals and Vision findings.'}));
 return form;
}
it('shows Vitals and both Vision sections inline; saves both atomically before Doctor review',async()=>{
 const api=apiFor();await start(api);const form=await screen.findByRole('form',{name:'Vitals and Vision'});
 expect(screen.queryByRole('dialog',{name:'Vitals',exact:true})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Choose another worker',exact:true})).toBeVisible();
 for(const name of ['Vision without glasses','Vision with glasses'])expect(within(form).getByRole('region',{name})).toBeVisible();
 for(const label of ['Distance right without glasses','Distance right with glasses'])expect(within(form).getByLabelText(label)).toHaveValue('');
 await fillExamination();await userEvent.click(within(form).getByRole('button',{name:'Save & continue to Doctor review'}));
 expect(await screen.findByRole('region',{name:'Medical report',exact:true})).toBeVisible();
 expect(screen.queryByRole('dialog',{name:'Medical report',exact:true})).not.toBeInTheDocument();
 expect(api.post).toHaveBeenCalledWith(`/preemployment/${initial.id}/examination`,expect.objectContaining({version:1,reviewed:true,vitals:expect.objectContaining({height:170}),vision:expect.objectContaining({far_right_wo:'6/6',far_right_w:''})}));
 expect(api.post.mock.calls.some(([path])=>path.endsWith('/vitals')||path.endsWith('/vision')||path.endsWith('/finalize'))).toBe(false);
});
it('rejects incomplete corrected Vision without saving either section',async()=>{
 const api=apiFor();await start(api);const form=await fillExamination();
 await userEvent.type(within(form).getByLabelText('Distance right with glasses'),'6/9');
 await userEvent.click(within(form).getByRole('checkbox',{name:'I have reviewed the Vitals and Vision findings.'}));
 await userEvent.click(within(form).getByRole('button',{name:'Save & continue to Doctor review'}));
 await waitFor(()=>expect(within(form).getAllByText('Enter all four corrected results or leave all four blank.')).toHaveLength(2));
 expect(api.post.mock.calls.some(([path])=>path.endsWith('/examination'))).toBe(false);
 expect(within(form).getByLabelText('Height (cm)')).toHaveValue(170);
});
it('loads the selected examination and saved results without creating a duplicate',async()=>{
 window.history.replaceState({},'',`/?view=pre-emp&tab=entry&examination=${initial.id}`);
 const api=apiFor({...initial,vitals_status:'Done',vitals:{height:171},vision_status:'Done',vision:{far_right_wo:'6/9'}});
 render(<PreEmploymentPage api={api} session={session}/>);const form=await screen.findByRole('form',{name:'Vitals and Vision'});
 expect(within(form).getByLabelText('Height (cm)')).toHaveValue(171);
 expect(within(form).getByLabelText('Distance right without glasses')).toHaveValue('6/9');
 expect(screen.queryByRole('dialog',{name:'Medical report',exact:true})).not.toBeInTheDocument();
 await waitFor(()=>expect(screen.getByRole('button',{name:'Review & declare fitness'})).toBeEnabled());
 expect(api.post.mock.calls.some(([path])=>path==='/preemployment')).toBe(false);
});
it('retains both drafts after a conflict and compares the current version before saving',async()=>{
 const api=apiFor(),post=api.post.getMockImplementation(),get=api.request.getMockImplementation();let failed=false;
 api.post.mockImplementation((path,body)=>{if(path.endsWith('/examination')&&!failed){failed=true;return Promise.reject(Error('Changed elsewhere.'));}return post(path,body);});
 await start(api);const form=await fillExamination();await userEvent.click(within(form).getByRole('button',{name:'Save & continue to Doctor review'}));
 expect(await within(form).findByText('Changed elsewhere.')).toBeVisible();
 api.request.mockImplementation(path=>path===`/preemployment/${initial.id}`?Promise.resolve({...clone(initial),version:2,vitals:{height:175}}):get(path));
 await userEvent.click(within(form).getByRole('button',{name:'Reload saved results'}));
 await waitFor(()=>expect(within(form).getByLabelText('Height (cm)')).toBeEnabled());
 expect(within(form).getByLabelText('Height (cm)')).toHaveValue(170);
 expect(within(form).getByLabelText('Distance right without glasses')).toHaveValue('6/6');
 expect(form.querySelector('.preemp-reloaded-results')).toHaveTextContent('175');
 for(const name of ['I have compared my entries with the latest saved results.','I have reviewed the Vitals and Vision findings.'])await userEvent.click(within(form).getByRole('checkbox',{name}));
 await userEvent.click(within(form).getByRole('button',{name:'Save & continue to Doctor review'}));
 await waitFor(()=>expect(api.post).toHaveBeenCalledWith(`/preemployment/${initial.id}/examination`,expect.objectContaining({version:2,vitals:expect.objectContaining({height:170})})));
});
it('keeps both drafts when browsing tabs and returning to the module',async()=>{
 const api=apiFor();const view=render(<PreEmploymentPage api={api} session={session}/>);
 await userEvent.click(await screen.findByRole('button',{name:'Select worker 7'}));
 await userEvent.click(within(screen.getByRole('group',{name:'Candidate identity'}).closest('form')).getByRole('button',{name:'Start examination',exact:true}));
 const form=await screen.findByRole('form',{name:'Vitals and Vision'});await waitFor(()=>expect(within(form).getByLabelText('Height (cm)')).toBeEnabled());
 await userEvent.type(within(form).getByLabelText('Height (cm)'),'171');await userEvent.type(within(form).getByLabelText('Distance right without glasses'),'6/9');
 await userEvent.click(screen.getByRole('button',{name:'Examination parameters',exact:true}));
 expect(screen.getByText('Current examination is open')).toBeVisible();await userEvent.click(screen.getByRole('button',{name:'Resume examination'}));
 view.rerender(<PreEmploymentPage api={api} session={session} active={false}/>);
 act(()=>{window.history.pushState({},'','/?view=opd');window.dispatchEvent(new PopStateEvent('popstate'));});
 act(()=>{window.history.pushState({},'','/?view=pre-emp');window.dispatchEvent(new PopStateEvent('popstate'));});
 view.rerender(<PreEmploymentPage api={api} session={session} active/>);
 await waitFor(()=>expect(window.location.search).toContain('examination='+initial.id));
 expect(within(screen.getByRole('form',{name:'Vitals and Vision'})).getByLabelText('Height (cm)')).toHaveValue(171);
 expect(within(screen.getByRole('form',{name:'Vitals and Vision'})).getByLabelText('Distance right without glasses')).toHaveValue('6/9');
 expect(api.post.mock.calls.filter(([path])=>path==='/preemployment')).toHaveLength(1);
});
it('keeps the Examination parameters table but opens either measurements in the combined workspace',async()=>{
 window.history.replaceState({},'','/?view=pre-emp&tab=exam');const api=apiFor(),post=api.post.getMockImplementation();
 api.post.mockImplementation((path,body)=>path==='/preemployment/search'?Promise.resolve({items:[initial],total:1}):post(path,body));
 render(<PreEmploymentPage api={api} session={session}/>);await userEvent.click(await screen.findByRole('button',{name:'Vitals: Not Done',exact:true}));
 expect(await screen.findByRole('form',{name:'Vitals and Vision'})).toBeVisible();
 expect(screen.queryByRole('dialog',{name:'Vitals',exact:true})).not.toBeInTheDocument();
 expect(window.location.search).toContain('examination='+initial.id);
});
it('opens Doctor review from the report list inline and preserves its draft when correcting measurements',async()=>{
 window.history.replaceState({},'','/?view=pre-emp&tab=reports&stage=ready');
 const ready={...initial,vitals_status:'Done',vision_status:'Done',vitals:{height:170,weight:70},vision:{far_right_wo:'6/6',far_left_wo:'6/6',near_right_wo:'N6',near_left_wo:'N6',color_perception:'Normal'}};
 const api=apiFor(ready),post=api.post.getMockImplementation();
 api.post.mockImplementation((path,body)=>path==='/preemployment/search'?Promise.resolve({items:[ready],total:1}):post(path,body));
 render(<PreEmploymentPage api={api} session={session}/>);await userEvent.click(await screen.findByRole('button',{name:'Review & declare fitness',exact:true}));
 const review=await screen.findByRole('region',{name:'Medical report',exact:true});expect(review).toBeVisible();
 expect(screen.queryByRole('dialog',{name:'Medical report',exact:true})).not.toBeInTheDocument();
 const field=await within(review).findByLabelText('Observations',{exact:true});await userEvent.clear(field);await userEvent.type(field,'DUMMY retained review');
 await userEvent.click(within(review).getAllByRole('button',{name:'Back to examination',exact:true})[0]);
 expect(screen.getByRole('form',{name:'Vitals and Vision'})).toBeVisible();
 await userEvent.click(screen.getByRole('button',{name:'Review & declare fitness',exact:true}));
 expect(within(screen.getByRole('region',{name:'Medical report',exact:true})).getByLabelText('Observations',{exact:true})).toHaveValue('DUMMY retained review');
 expect(api.post.mock.calls.some(([path])=>path.endsWith('/finalize'))).toBe(false);
});
