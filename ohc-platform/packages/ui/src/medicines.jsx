import { useEffect, useRef, useState } from 'react';
import { canAccess } from './access.js';
import { prescriptionDoseUnits } from './prescription-directions.js';
import { Button, Empty, Field, Loading, Notice, PageTitle, Pagination, SurfacePanel, TableScroll } from './components.jsx';

const routes = ['Oral', 'External Usage', 'Gargle', 'Inhalation', 'Injection', 'Injection/Infusion', 'Instillation', 'Local', 'Mouthwall', 'Nasal', 'Per Rectal', 'Per Vaginum', 'Rectal/Vaginal', 'Topical', 'Transdermal'];
const frequencies = ['OD', 'BID', 'TID', 'stat', 'As directed'];
const emptyMedicine = () => ({ drug_name_and_dose: '', dose_unit: '', category: '', sub_category: '', brands: [''], route_of_administration: '', frequency: '', frequency_description: '' });

export function CatalogueForm({ api, medicine, onSaved, onCancel, busy, setBusy }) {
  const [form, setForm] = useState(() => medicine ? { ...emptyMedicine(), ...medicine, dose_unit: medicine.dose_unit || '', brands: medicine.brands.length ? medicine.brands : [''] } : emptyMedicine());
  const [error, setError] = useState('');
  const change = (key, value) => setForm(current => ({ ...current, [key]: value }));
  const changeBrand = (index, value) => change('brands', form.brands.map((brand, i) => i === index ? value : brand));
  const edit = Boolean(medicine);
  return <SurfacePanel title={edit ? `Edit medicine ${medicine.number}` : 'Medicine entry'}>
    <form onSubmit={async event => {
      event.preventDefault(); if (busy) return;
      const payload = { ...Object.fromEntries(Object.keys(emptyMedicine()).map(key => [key, form[key]])), brands: form.brands.map(brand => brand.trim()).filter(Boolean) };
      if (edit) payload.version = medicine.version;
      setBusy(true); setError('');
      try { const saved = edit ? await api.patch(`/medicines/${medicine.id}`, payload) : await api.post('/medicines', payload); if (!edit) setForm(emptyMedicine()); onSaved(saved, edit); }
      catch (e) { setError(e.message); } finally { setBusy(false); }
    }}>
      <fieldset disabled={busy} className="worker-fieldset"><legend className="sr-only">Medicine definition</legend><div className="form-grid medicine-form-grid"><Field label="Medicine name and dose" value={form.drug_name_and_dose} onChange={event => change('drug_name_and_dose', event.target.value)} required maxLength={300} autoComplete="off" /><Field label="Dose unit" value={form.dose_unit} onChange={event => change('dose_unit', event.target.value)}><option value="">Select unit</option>{prescriptionDoseUnits.map(unit => <option key={unit} value={unit}>{unit}</option>)}</Field><Field label="Category" value={form.category} onChange={event => change('category', event.target.value)} maxLength={200} autoComplete="off" /><Field label="Sub category" value={form.sub_category} onChange={event => change('sub_category', event.target.value)} maxLength={200} autoComplete="off" /><Field label="Route of administration" value={form.route_of_administration} onChange={event => change('route_of_administration', event.target.value)}><option value="">Not recorded</option>{routes.map(route => <option key={route}>{route}</option>)}</Field><Field label="Default frequency" value={form.frequency} onChange={event => change('frequency', event.target.value)}><option value="">Not recorded</option>{frequencies.map(frequency => <option key={frequency}>{frequency}</option>)}</Field><Field label="Frequency description" value={form.frequency_description} onChange={event => change('frequency_description', event.target.value)} maxLength={300} autoComplete="off" /></div>
      <fieldset className="brand-editor"><legend>Available brands</legend><p className="section-note">Brands support procurement and prescription selection. Leave this empty when no brand is prescribed.</p>{form.brands.map((brand, index) => <div className="brand-editor-row" key={index}><Field label={`Brand ${index + 1}`} value={brand} onChange={event => changeBrand(index, event.target.value)} maxLength={200} autoComplete="off" /><Button type="button" variant="secondary" disabled={form.brands.length === 1} onClick={() => change('brands', form.brands.filter((_, i) => i !== index))}>Remove brand {index + 1}</Button></div>)}<Button type="button" variant="secondary" onClick={() => change('brands', [...form.brands, ''])}>Add brand</Button></fieldset>
      </fieldset><Notice>{error}</Notice><div className="form-actions"><Button permission={edit ? "catalogue:manage" : "catalogue:create"} type="submit" busy={busy} disabled={busy}>{edit ? 'Save changes' : 'Save medicine'}</Button>{edit && <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>Cancel edit</Button>}</div>
    </form>
  </SurfacePanel>;
}

function ImportPanel({ api, onImported, busy, setBusy }) {
  const [file, setFile] = useState(null); const [preview, setPreview] = useState(null); const [error, setError] = useState(''); const input = useRef(null);
  const inspect = async () => { if (!file || busy) return; setBusy(true); setError(''); try { setPreview(await api.upload('/medicines/import/preview', file)); } catch (e) { setPreview(null); setError(e.message); } finally { setBusy(false); } };
  const importRows = async () => { if (!file || !preview || preview.errors.length || busy) return; setBusy(true); setError(''); try { const result = await api.upload('/medicines/import', file); setPreview(null); setFile(null); if (input.current) input.current.value = ''; onImported(result.count); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return <SurfacePanel title="Bulk upload"><p className="section-note">Upload one .xlsx or .xls worksheet with a <strong>Drug Name and Dose</strong> column. The preview validates all rows before any medicine is saved; unsupported or duplicate rows block the import.</p><div className="upload-control"><label htmlFor="medicine-workbook">Catalogue workbook (.xlsx or .xls)</label><input id="medicine-workbook" ref={input} disabled={busy} type="file" accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" onChange={event => { setFile(event.target.files?.[0] || null); setPreview(null); setError(''); }} /><Button permission="catalogue:import" variant="secondary" disabled={!file || busy} busy={busy} onClick={inspect}>Preview workbook</Button></div><Notice>{error}</Notice>{preview && <div className="import-preview"><p><strong>{preview.total_rows}</strong> row{preview.total_rows === 1 ? '' : 's'} found · <strong>{preview.valid_rows}</strong> ready to import</p>{preview.errors.length > 0 && <Notice>{preview.errors.map(problem => <span key={`${problem.row}-${problem.message}`}>Row {problem.row}: {problem.message}<br /></span>)}</Notice>}{preview.rows.length > 0 && <TableScroll><table><caption className="sr-only">Medicine import preview</caption><thead><tr>{['Medicine', 'Category', 'Sub category', 'Brands', 'Route', 'Frequency'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{preview.rows.map((row, index) => <tr key={`${row.drug_name_and_dose}-${index}`}><td><strong>{row.drug_name_and_dose}</strong></td><td>{row.category || '—'}</td><td>{row.sub_category || '—'}</td><td>{row.brands.join(', ') || '—'}</td><td>{row.route_of_administration || '—'}</td><td>{row.frequency || '—'}</td></tr>)}</tbody></table></TableScroll>}<div className="form-actions"><Button permission="catalogue:import" disabled={busy || preview.errors.length > 0 || preview.valid_rows === 0} busy={busy} onClick={importRows}>Confirm &amp; import {preview.valid_rows} medicine{preview.valid_rows === 1 ? '' : 's'}</Button></div></div>}</SurfacePanel>;
}

function CatalogueList({ api, admin, revision, onEdit, onChanged, busy, setBusy }) {
  const [search, setSearch] = useState(''); const [page, setPage] = useState(1);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [retry, setRetry] = useState(0); const [mutationError, setMutationError] = useState('');
  const [state, setState] = useState({ key: null });
  const key = JSON.stringify([search, page, includeArchived, revision, retry]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => api.request(`/medicines?page=${page}&page_size=10&include_archived=${includeArchived}&search=${encodeURIComponent(search)}`).then(data => {
      if (!active) return;
      setState({ key, data });
      if (page > 1 && (page - 1) * 10 >= data.total) setPage(Math.max(1, Math.ceil(data.total / 10)));
    }).catch(error => { if (active) setState({ key, error: error.message }); }), 200);
    return () => { active = false; clearTimeout(timer); };
  }, [api, key, page, includeArchived, search]);
  const mutate = async (medicine, operation) => {
    if (busy) return;
    if (operation === 'archive' && !window.confirm(`Delete ${medicine.drug_name_and_dose} from the catalogue? Historical prescriptions retain their saved details.`)) return;
    setBusy(true); setMutationError('');
    try {
      if (operation === 'archive') await api.delete(`/medicines/${medicine.id}?version=${medicine.version}`);
      else await api.post(`/medicines/${medicine.id}/restore`, { version: medicine.version });
      onChanged();
    } catch (error) { setMutationError(error.message); if ([404, 409].includes(error.status)) setRetry(value => value + 1); }
    finally { setBusy(false); }
  };
  return <SurfacePanel title="All medicines">
    <div className="catalogue-filters"><Field label="Search catalogue" type="search" disabled={busy} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} maxLength={250} /><Button variant="secondary" disabled={busy} onClick={() => { setSearch(''); setPage(1); }}>Clear search</Button>{admin && <label className="checkbox-row"><input type="checkbox" disabled={busy} checked={includeArchived} onChange={event => { setIncludeArchived(event.target.checked); setPage(1); }} />Include archived</label>}</div>
    <Notice>{mutationError}</Notice>
    {state.key !== key ? <Loading /> : state.error ? <><Notice>{state.error}</Notice><Button variant="secondary" onClick={() => setRetry(value => value + 1)}>Try again</Button></> : <>
      {state.data?.items.length ? <TableScroll><table className="medicine-table"><caption className="sr-only">Medicine catalogue</caption><thead><tr>{['ID', 'Medicine name and dose', 'Category', 'Brands', 'Route / frequency', ...(admin ? ['Action'] : [])].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{state.data.items.map(medicine => <tr key={medicine.id}><td>{medicine.number}</td><td><strong>{medicine.drug_name_and_dose}</strong>{medicine.archived && <span className="cell-subtitle">Archived</span>}<span className="cell-subtitle">{medicine.sub_category || 'No sub category'}</span></td><td>{medicine.category || '—'}</td><td>{medicine.brands.join(', ') || '—'}</td><td>{medicine.route_of_administration || '—'}<span className="cell-subtitle">{medicine.frequency || 'No default frequency'}{medicine.frequency_description ? `; ${medicine.frequency_description}` : ''}</span></td>{admin && <td><div className="worker-row-actions">{medicine.archived ? <Button permission="catalogue:manage" variant="secondary" disabled={busy} onClick={() => mutate(medicine, 'restore')}>Restore</Button> : <><Button permission="catalogue:manage" variant="secondary" disabled={busy} onClick={() => onEdit(medicine)}>Edit</Button><Button permission="catalogue:manage" variant="ghost" disabled={busy} onClick={() => mutate(medicine, 'archive')}>Delete</Button></>}</div></td>}</tr>)}</tbody></table></TableScroll> : <Empty title="No medicines found" description={search ? 'Try a different medicine, category, sub category or brand.' : 'Add a medicine or import a catalogue workbook to begin.'} />}
      <Pagination page={page} total={state.data?.total || 0} pageSize={10} onPage={setPage} />
    </>}
  </SurfacePanel>;
}


export function MedicinesPage({ api, session, embedded = false }) {
  const admin = canAccess(session, 'catalogue:manage', session.user.role === 'ADMIN'); const [tab, setTab] = useState(canAccess(session, 'catalogue:create') ? 'entry' : 'list'); const [busy, setBusy] = useState(false); const [editing, setEditing] = useState(null); const [revision, setRevision] = useState(0); const [message, setMessage] = useState('');
  const saved = (medicine, edited) => { setEditing(null); setRevision(value => value + 1); setMessage(`${medicine.drug_name_and_dose} saved.`); if (edited) setTab('list'); };
  const tabs = [['entry', editing ? 'Edit medicine' : 'Medicine Entry'], ['import', 'Bulk Upload'], ['list', 'All Medicines']].filter(([key]) => canAccess(session, key === 'entry' ? (editing ? 'catalogue:manage' : 'catalogue:create') : key === 'import' ? 'catalogue:import' : 'catalogue:read'));
  
  return <>{!embedded && <PageTitle title="Medicine catalogue" description="Maintain medicine definitions separately from central-stock batches, expiry, costs and dispensing." />}<div className="clinical-tabs" role="group" aria-label="Medicine catalogue sections">{tabs.map(([value, label]) => <Button key={value} disabled={busy} variant={tab === value ? 'primary' : 'secondary'} aria-pressed={tab === value} onClick={() => { setTab(value); if (value !== 'entry') setEditing(null); }}>{label}</Button>)}</div><Notice success>{message}</Notice>{tab === 'entry' && <CatalogueForm key={editing?.id || 'new'} api={api} medicine={editing} busy={busy} setBusy={setBusy} onSaved={saved} onCancel={() => { setEditing(null); setTab('list'); }} />}{canAccess(session, 'catalogue:import') && <div hidden={tab !== 'import'}><ImportPanel api={api} busy={busy} setBusy={setBusy} onImported={count => { setRevision(value => value + 1); setMessage(`${count} medicine${count === 1 ? '' : 's'} imported.`); }} /></div>}{tab === 'list' && <CatalogueList api={api} admin={admin} busy={busy} setBusy={setBusy} revision={revision} onEdit={medicine => { setEditing(medicine); setTab('entry'); }} onChanged={() => { setRevision(value => value + 1); setMessage('Catalogue updated.'); }} />}</>;
}
