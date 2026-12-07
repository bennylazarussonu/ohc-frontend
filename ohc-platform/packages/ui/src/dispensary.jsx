import { useEffect, useRef, useState } from 'react';
import { canAccess } from './access.js';
import Decimal from 'decimal.js';
import { ArrowDownToLine, ArrowUpToLine, GripVertical } from 'lucide-react';
import { Button, Empty, Field, Loading, Notice, PageTitle, Pagination, SurfacePanel, TableScroll } from './components.jsx';
import { CatalogueForm } from './medicines.jsx';
import { useResource } from './hooks.js';
import { RecordDialog } from './record-dialog.jsx';
import { DispensingPage } from './dispensing.jsx';
import { StockPage } from './dispensary-workspace/stock.jsx';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const rowDraft = item => ({ ...item, rowId: crypto.randomUUID(), brand: '', units: '', gst_rate: '', unit_cost: '', expiry_date: '' });
const Money = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
function calculated(value, gst, operation, units) {
  try {
    const money = new Money(value);
    if (!money.isFinite()) return '';
    if (operation === 'amount') return money.times(units).toFixed(2);
    if (operation === 'per-unit') return money.div(units).toFixed(4);
    const multiplier = new Money(gst).div(100).plus(1);
    return (operation === 'exclusive' ? money.div(multiplier) : money.times(multiplier)).toFixed(4);
  } catch { return ''; }
}
function download(blob, name) {
  const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function AddBUItem({ api, busy, setBusy, onSaved, onClose, target }) {
  const [mode, setMode] = useState('existing'); const [search, setSearch] = useState(''); const [error, setError] = useState('');
  const resource = useResource(api, `/medicines?page=1&page_size=20&search=${encodeURIComponent(search)}`);
  const saveItem = data => target ? api.patch('/bu-list/' + target.id, { ...data, version: target.version }) : api.post('/bu-list', data);
  const createApi = { ...api, post: async (_path, data) => { const saved = await saveItem({ new_medicine: data }); return saved.medicine; } };
  return <RecordDialog title="Add Item" busy={busy} onClose={onClose}><div className="module-tabs"><Button variant={mode === 'existing' ? 'primary' : 'secondary'} disabled={busy} onClick={() => setMode('existing')}>Existing medicine</Button><Button variant={mode === 'new' ? 'primary' : 'secondary'} disabled={busy} onClick={() => setMode('new')}>New medicine</Button></div><Notice>{error}</Notice>{mode === 'new' ? <CatalogueForm api={createApi} busy={busy} setBusy={setBusy} onSaved={onSaved} /> : <><Field label="Find medicine to add" value={search} onChange={event => setSearch(event.target.value)} />{resource.loading ? <Loading /> : resource.error ? <Notice>{resource.error}</Notice> : <ul className="procurement-add-list">{resource.data?.items.map(item => <li key={item.id}><span>{item.drug_name_and_dose}</span><Button disabled={busy} variant="secondary" onClick={async () => { setBusy(true); setError(''); try { await saveItem({ medicine_id: item.id }); onSaved(); } catch (e) { setError(e.message); } finally { setBusy(false); } }}>Add {item.drug_name_and_dose}</Button></li>)}</ul>}</>}</RecordDialog>;
}

export function DispensaryPage({ api, session, active = true, workspaceSection, workspaceTool, initialRecordId }) {
  const [localTab, setTab] = useState('Dispense');
  const embedded = Boolean(workspaceSection);
  const tab = embedded ? workspaceSection === 'stock' ? workspaceTool === 'worksheet' ? 'Procurement' : workspaceTool === 'inventory' ? 'Inventory' : 'Dispense' : 'Dispense' : localTab;
  const dispensingView = embedded ? ({ prescriptions: 'Fill Prescription', history: 'History', verify: 'Verify Stock', reconcile: 'Stock Reconciliation', balance: 'Balance Sheet' }[workspaceTool] || 'Dispense') : undefined;
  const [rows, setRows] = useState([]); const [search, setSearch] = useState('');
  const [openingReason, setOpeningReason] = useState('');
  const [supplier, setSupplier] = useState(''); const [date, setDate] = useState(today); const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const [loadError, setLoadError] = useState(''); const [error, setError] = useState('');
  const [revision, setRevision] = useState(0); const [saved, setSaved] = useState(null); const [add, setAdd] = useState(false); const [edit, setEdit] = useState(null);
  const [file, setFile] = useState(null); const [preview, setPreview] = useState(null); const dragId = useRef(null); const saving = useRef(false);
  const rowsRef = useRef([]);
  useEffect(() => { rowsRef.current = rows; }, [rows]);
  const admin = canAccess(session, 'stock:opening', session.user.role === 'ADMIN');
  const canLoadWorksheet = !session.access?.configured || admin && canAccess(session, 'catalogue:read');
  useEffect(() => {
    if (!canLoadWorksheet) return;
    let active = true;
    const load = async () => {
      const first = await api.request('/bu-list?page=1&page_size=100');
      if (first.total > 1000) throw new Error('The worksheet supports up to 1000 BU items. Narrow the procurement list before receiving.');
      const all = [...first.items];
      for (let page = 2; all.length < first.total; page++) {
        const next = await api.request(`/bu-list?page=${page}&page_size=100`);
        if (!next.items.length) throw new Error('The purchase list changed. Load the latest list and try again.');
        all.push(...next.items);
      }
      const importedMasters = new Map();
      const sourceIds = new Set(all.map(item => item.id));
      for (const row of rowsRef.current.filter(item => item.imported && !sourceIds.has(item.id))) {
        if (importedMasters.has(row.medicine_id)) continue;
        try { importedMasters.set(row.medicine_id, await api.request(`/medicines/${row.medicine_id}`)); }
        catch (e) { if (e.status !== 404) throw e; importedMasters.set(row.medicine_id, null); }
      }
      if (!active) return;
      setRows(previous => {
        const refreshed = new Map(all.map(item => [item.id, item]));
        const linked = new Map(all.filter(item => item.matched).map(item => [item.medicine_id, item]));
        const retained = previous.map(row => {
          const item = refreshed.get(row.id) || (row.imported && linked.get(row.medicine_id));
          if (item) return { ...row, ...item };
          const master = importedMasters.get(row.medicine_id);
          return master ? { ...row, item_name: master.drug_name_and_dose, medicine: master, matched: true } : { ...row, matched: false };
        });
        const present = new Set(retained.map(row => row.id));
        return [...retained, ...all.filter(item => !present.has(item.id)).map(rowDraft)];
      });
      setLoadError(''); setLoading(false);
    };
    load().catch(e => { if (active) { setLoadError(e.message); setLoading(false); } });
    return () => { active = false; };
  }, [api, revision, canLoadWorksheet]);
  const update = (id, key, value) => setRows(current => current.map(row => row.rowId !== id ? row : { ...row, [key]: value }));
  const move = (id, target) => setRows(current => {
    const source = current.find(row => row.rowId === id); if (!source) return current;
    const rest = current.filter(row => row.rowId !== id); rest.splice(Math.max(0, Math.min(target, rest.length)), 0, source); return rest;
  });
  const clear = () => { setRows(current => current.map(row => ({ ...row, brand: '', units: '', gst_rate: '', unit_cost: '', expiry_date: '' }))); setSupplier(''); setOpeningReason(''); setDate(today()); setFile(null); setPreview(null); setRequestKey(crypto.randomUUID()); setError(''); };
  const reload = () => { setLoading(true); setRevision(value => value + 1); };
  const payloadItem = row => ({ medicine_id: row.medicine_id, medicine_version: row.medicine.version, brand: row.brand, units: Number(row.units), gst_rate: row.gst_rate, unit_cost: row.unit_cost, expiry_date: row.expiry_date || null });
  const visible = rows.filter(row => row.item_name.toLowerCase().includes(search.toLowerCase()) || row.brand.toLowerCase().includes(search.toLowerCase()));
  const exportSheet = async () => {
    setBusy(true); setError('');
    try {
      const items = rows.filter(row => row.matched).map(row => ({ ...payloadItem(row), units: String(row.units), expiry_date: row.expiry_date }));
      const blob = await api.request('/procurements/template', items.length ? { method: 'POST', body: JSON.stringify({ items }), responseType: 'blob' } : { responseType: 'blob' });
      download(blob, 'procurement-worksheet.xlsx');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return <>{!embedded && <><PageTitle title="Dispensary" description="Receive supplies, dispense medicines and inspect central stock." action={session.organisation?.pharmacy_mode === 'internal' && session.organisation.modules.includes('pharmacy') && session.permissions.some(permission => ['procurement:manage', 'procurement:recommend', 'procurement:approve'].includes(permission)) && <a className="button button-secondary" href="?view=pharmacy">Indents &amp; IOC</a>} /><div className="module-tabs" aria-label="Dispensary sections">{['Procurement', 'Dispense', 'Inventory'].map(label => <Button key={label} variant={tab === label ? 'primary' : 'secondary'} aria-pressed={tab === label} disabled={busy} onClick={() => setTab(label)}>{label === 'Procurement' ? 'Starting balances' : label}</Button>)}</div></>}<div hidden={tab !== 'Procurement'}><SurfacePanel title="Starting balances" className="starting-balance-panel" action={admin && <Button variant="secondary" disabled={busy || loading} onClick={() => setAdd({})}>Add item to count</Button>}><p className="section-note">{admin ? 'Record stock already held when setting up the dispensary. For a new delivery, use ' : 'An Administrator records starting balances. For a new delivery, use '}<a href="?view=dispensary&section=orders">Receive delivery</a>. Approved orders and verified invoices are required.</p><div hidden={!admin}><Notice success>{saved && `Starting balance ${saved.number} saved`}</Notice>{saved && <p className="section-note">Total value ₹{saved.total_cost}. Stock has been updated.</p>}<Notice>{error || loadError}</Notice>{loadError && <Button variant="secondary" disabled={busy} onClick={reload}>Try loading items again</Button>}<form onSubmit={async event => {
    event.preventDefault(); if (!admin || saving.current || busy || loading || loadError) return;
    const entered = rows.filter(row => ['brand', 'units', 'gst_rate', 'unit_cost', 'expiry_date'].some(key => row[key] !== ''));
    if (!entered.length) { setError('Enter units for at least one medicine.'); return; }
    const incomplete = entered.find(row => row.units === '' || row.gst_rate === '' || row.unit_cost === '');
    if (incomplete) { setError(`Complete units, GST and cost per unit for ${incomplete.item_name} before saving.`); return; }
    if (entered.some(row => !row.matched)) { setError('Choose a medicine for each unmatched item before receiving stock.'); return; }
    saving.current = true; setBusy(true); setError('');
    const data = { request_key: requestKey, receipt_type: 'opening_stock', opening_reason: openingReason.trim(), procured_from: supplier, procurement_date: date, items: entered.map(payloadItem) };
    try { await api.post('/procurements/preview', data); const result = await api.post('/procurements', data); clear(); setSaved(result); reload(); }
    catch (e) { setError(e.message); } finally { saving.current = false; setBusy(false); }
  }}><fieldset className="worker-fieldset starting-balance-fields" disabled={busy || loading || Boolean(loadError)}><legend className="sr-only">Starting balance details</legend><div className="starting-balance-context"><Field label="Stock source / supplier" value={supplier} required maxLength={200} onChange={event => setSupplier(event.target.value)} /><Field label="Stock count date" type="date" required max={today()} value={date} onChange={event => setDate(event.target.value)} /><Field label="Reason / reference" value={openingReason} required maxLength={1000} placeholder="Stock count reference" onChange={event => setOpeningReason(event.target.value)} /></div><div className="starting-balance-toolbar"><Field label="Find an item" type="search" placeholder="Medicine or brand" value={search} onChange={event => setSearch(event.target.value)} /><div className="form-actions"><Button variant="secondary" onClick={reload}>Refresh item details</Button><Button variant="secondary" onClick={exportSheet}>Excel template</Button><Button variant="ghost" onClick={() => { if (window.confirm('Clear all unsaved starting balances?')) { clear(); setSaved(null); } }}>Clear entries</Button></div></div><p className="section-note">Enter quantity, cost per unit and GST. Use 0 for free stock or no GST. Entries stay while you move between sections.</p>{loading ? <Loading /> : rows.length ? <TableScroll><table className="procurement-table"><caption className="sr-only">Starting stock balances</caption><thead><tr>{['Order', 'Item name', 'Brand', 'Quantity', 'Rate excl. GST', 'GST %', 'Rate incl. GST', 'Cost per unit', 'Expiry', 'Amount', ...(admin ? ['Actions'] : [])].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{visible.map(row => {
    const validPrice = row.unit_cost !== '' && row.gst_rate !== ''; const name = row.item_name; const index = rows.findIndex(item => item.rowId === row.rowId);
    return <tr key={row.rowId} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!busy) move(dragId.current, index); }}><td><span className="procurement-order"><span draggable={!busy} onDragStart={event => { dragId.current = row.rowId; event.dataTransfer.setData('text/plain', row.rowId); }} title={`Drag ${name}`}><GripVertical size={16} /></span>{index + 1}</span><div className="procurement-move"><Button variant="icon" aria-label={`Move ${name} to top`} disabled={index === 0} onClick={() => move(row.rowId, 0)}><ArrowUpToLine size={15} /></Button><Button variant="icon" aria-label={`Move ${name} to bottom`} disabled={index === rows.length - 1} onClick={() => move(row.rowId, rows.length - 1)}><ArrowDownToLine size={15} /></Button></div></td><td><strong>{name}</strong>{!row.matched && <span className="cell-subtitle">Choose the matching medicine</span>}</td><td><input aria-label={`Brand for ${name}`} list={`brands-${row.rowId}`} maxLength={200} value={row.brand} onChange={event => update(row.rowId, 'brand', event.target.value)} /><datalist id={`brands-${row.rowId}`}>{row.medicine?.brands.map(brand => <option key={brand} value={brand} />)}</datalist></td><td><input aria-label={`Units for ${name}`} type="number" min="1" max="1000000000" step="1" value={row.units} onChange={event => update(row.rowId, 'units', event.target.value)} /></td><td><input aria-label={`Rate excluding GST for ${name}`} type="number" min="0" step="0.0001" disabled={row.gst_rate === ''} value={validPrice ? calculated(row.unit_cost, row.gst_rate, 'exclusive') : ''} onChange={event => update(row.rowId, 'unit_cost', event.target.value === '' ? '' : calculated(event.target.value, row.gst_rate, 'inclusive'))} /></td><td><input aria-label={`GST % for ${name}`} type="number" min="0" max="100" step="0.01" value={row.gst_rate} onChange={event => update(row.rowId, 'gst_rate', event.target.value)} /></td>{['Rate including GST', 'Cost per unit'].map(label => <td key={label}><input aria-label={`${label} for ${name}`} type="number" min="0" max="1000000000" step="0.0001" value={row.unit_cost} onChange={event => update(row.rowId, 'unit_cost', event.target.value)} /></td>)}<td><input aria-label={`Expiry for ${name}`} type="date" min={date} value={row.expiry_date} onChange={event => update(row.rowId, 'expiry_date', event.target.value)} /></td><td><input aria-label={`Amount for ${name}`} type="number" min="0" step="0.01" disabled={!row.units} value={row.unit_cost !== '' && row.units ? calculated(row.unit_cost, row.gst_rate, 'amount', row.units) : ''} onChange={event => update(row.rowId, 'unit_cost', event.target.value === '' ? '' : calculated(event.target.value, row.gst_rate, 'per-unit', row.units))} /></td>{admin && <td>{row.matched ? <Button variant="ghost" onClick={async () => { setBusy(true); setError(''); try { setEdit(await api.request('/medicines/' + row.medicine_id)); } catch (e) { setError(e.message); } finally { setBusy(false); } }}>Edit medicine</Button> : row.imported ? <span className="section-note">Restore this medicine in the medicine list, then refresh the details.</span> : <Button variant="ghost" onClick={() => setAdd({ target: row })}>Link medicine</Button>}</td>}</tr>;
  })}</tbody></table></TableScroll> : <Empty title="No items added" description="Choose Add item to count, or upload your starting balances from Excel." />}<div className="form-actions"><Button type="submit" disabled={!rows.length || busy || loading} busy={busy}>Save starting balances</Button></div></fieldset></form><div className="procurement-import"><label htmlFor="procurement-workbook">Starting balances Excel file (.xlsx or .xls)</label><input key={requestKey} id="procurement-workbook" type="file" accept=".xlsx,.xls" disabled={busy || loading} onChange={event => { setFile(event.target.files?.[0] || null); setPreview(null); }} /><Button variant="secondary" disabled={busy || loading || !file} onClick={async () => { setBusy(true); setError(''); try { setPreview(await api.upload('/procurements/import/preview', file)); } catch (e) { setError(e.message); } finally { setBusy(false); } }}>Preview Excel import</Button>{preview && <><p>{preview.valid} ready · {preview.invalid} need correction</p>{preview.items.map(item => <p key={item.row}>Row {item.row}: {item.name} — {item.error || 'Ready'}</p>)}<Button disabled={busy || loading || preview.invalid > 0 || !preview.valid} onClick={() => {
    if (!window.confirm('Replace worksheet entries with this preview? Supplier and date stay unchanged.')) return;
    setRows(preview.items.map(item => {
      const data = item.data; const existing = rows.find(row => row.medicine_id === data.medicine_id);
      return { imported: true, ...rowDraft(existing || { id: crypto.randomUUID(), item_name: item.name, matched: true, medicine_id: data.medicine_id, medicine: { id: data.medicine_id, version: data.medicine_version, brands: [] } }), ...data, units: String(data.units), gst_rate: String(data.gst_rate), unit_cost: String(data.unit_cost), expiry_date: data.expiry_date || '', medicine: { ...(existing?.medicine || { brands: [] }), id: data.medicine_id, version: data.medicine_version } };
    })); setPreview(null); setFile(null); setRequestKey(crypto.randomUUID()); setSaved(null);
  }}>Use imported worksheet</Button></>}</div></div></SurfacePanel></div>{canAccess(session, ({ 'Fill Prescription': 'dispense:read', History: 'dispense:read', 'Verify Stock': 'stock:read', 'Stock Reconciliation': 'stock:read', 'Balance Sheet': 'reports:read' })[dispensingView] || 'dispense:read') && <div hidden={tab !== 'Dispense'}><DispensingPage initialRecordId={initialRecordId} api={api} active={active && tab === 'Dispense'} view={dispensingView} showNavigation={!embedded} onBusyChange={setBusy} onStockChanged={() => setRevision(value => value + 1)} canReturn={['ADMIN', 'DOCTOR', 'EMPLOYEE'].includes(session.user.role)} /></div>}{canAccess(session, 'stock:read') && <div hidden={tab !== 'Inventory'}><StockPage api={api} session={session} revision={revision} active={active && tab === 'Inventory'} /></div>}{add && <AddBUItem target={add.target} api={api} busy={busy} setBusy={setBusy} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); reload(); }} />}{edit && <RecordDialog title="Edit procurement medicine" busy={busy} onClose={() => setEdit(null)}><CatalogueForm api={api} medicine={edit} busy={busy} setBusy={setBusy} onCancel={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} /></RecordDialog>}</>;
}

