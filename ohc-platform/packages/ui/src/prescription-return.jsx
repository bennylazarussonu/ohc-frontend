import { useEffect, useRef } from 'react';
import { Button, Field, Loading, Notice, TableScroll, dateTime } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { dateOnly } from './worker-fields.jsx';

export function PrescriptionReturnDialog({ api, draft, setDraft, onClose, onSaved, onBusyChange, source = 'medicine' }) {
  const lock = useRef(false);
  const supply = source === 'supply';
  const path = `/dispensing/${supply ? 'supplies/' : ''}${draft.id}/returns`;
  useEffect(() => {
    if (draft.preview || draft.loadError) return;
    let current = true;
    api.request(path).then(preview => { if (current) setDraft(value => ({ ...value, preview })); })
      .catch(error => { if (current) setDraft(value => ({ ...value, loadError: error.message })); });
    return () => { current = false; };
  }, [api, path, draft.preview, draft.loadError, setDraft]);
  const update = changes => setDraft(value => value ? { ...value, ...changes } : value);
  const reload = async () => {
    if (lock.current || draft.uncertain) return;
    lock.current = true; onBusyChange?.(true); update({ busy: true });
    try {
      const preview = await api.request(path);
      setDraft(value => {
        const eligible = new Set(preview.rows.filter(row => row.returnable_units > 0).map(row => String(row.allocation_index)));
        const quantities = Object.fromEntries(Object.entries(value.quantities).filter(([key]) => eligible.has(key)));
        const removed = Object.keys(quantities).length !== Object.keys(value.quantities).length;
        return { ...value, preview, quantities, error: '', loadError: '', requestKey: crypto.randomUUID(), reviewNote: removed ? 'Some batches are no longer eligible to return. Their entered quantities were cleared; your other entries are kept. Review the updated quantities below.' : '' };
      });
    }
    catch (error) { update({ error: error.message }); }
    finally { lock.current = false; onBusyChange?.(false); update({ busy: false }); }
  };
  const submit = async recover => {
    if (lock.current) return;
    let data = draft.lastAttempt;
    if (!recover) {
      const items = draft.preview.rows.filter(row => draft.quantities[row.allocation_index]).map(row => ({ allocation_index: row.allocation_index,
        units: Number(draft.quantities[row.allocation_index]), batch_version: row.batch_version }));
      if (!items.length || items.some(item => !Number.isInteger(item.units) || item.units < 1)) { update({ error: 'Enter at least one positive whole return quantity.' }); return; }
      data = { request_key: draft.requestKey, reason: draft.reason, stock_checked: draft.checked, items };
    }
    lock.current = true; onBusyChange?.(true); update({ busy: true, error: '' });
    try { const result = await api.post(path, data); onSaved(result); }
    catch (error) { update({ error: error.message, lastAttempt: data, uncertain: !error.status || error.status >= 500 }); }
    finally { lock.current = false; onBusyChange?.(false); update({ busy: false }); }
  };
  return <RecordDialog title={supply ? 'Return unused supplies' : 'Return unused medicines'} wide busy={draft.busy || (supply && draft.uncertain)} onClose={onClose}>
    {draft.loadError ? <><Notice>{draft.loadError}</Notice><Button variant="secondary" onClick={() => update({ loadError: '' })}>Retry return details</Button></> : !draft.preview ? <Loading /> : <>
      <p><strong>{supply ? draft.preview.item_name : draft.preview.worker.name}</strong> · {supply ? 'Issue' : 'Dispensing entry'} {draft.preview.number}</p>
      <p className="section-note">{supply ? 'Checked usable returns go to the original batch. Issued, returned and net quantities stay visible in its history.' : 'Returns go to the original batch. The prescription stays unchanged; returns do not reopen supplied quantities.'}</p>
      <form onSubmit={event => { event.preventDefault(); submit(false); }}>
        <fieldset className="worker-fieldset" disabled={draft.busy || draft.uncertain}><legend className="sr-only">{supply ? 'Unused supply return' : 'Unused medicine return'}</legend>
          {supply ? <div className="supply-return-list">{draft.preview.rows.map(row => <article className="supply-return-card" key={row.allocation_index}>
            <header><strong>{row.manufacturer_batch || row.batch_number || 'Original batch'}</strong><span>{row.brand || 'Brand not recorded'} · Expiry {row.expiry_date ? dateOnly(row.expiry_date) : 'Not recorded'}</span></header>
            <dl><div><dt>Issued</dt><dd>{row.dispensed_units}</dd></div><div><dt>Returned</dt><dd>{row.returned_units}</dd></div><div><dt>Net used / held</dt><dd>{row.net_units}</dd></div></dl>
            {row.returnable_units > 0 ? <Field label="Return now" type="number" min="1" max={row.returnable_units} step="1" aria-label={`Return quantity for allocation ${row.allocation_index + 1}`} value={draft.quantities[row.allocation_index] || ''} onChange={event => update({ quantities: { ...draft.quantities, [row.allocation_index]: event.target.value } })} /> : <p className="section-note">{row.eligible ? 'Fully returned' : 'Expired or unavailable — keep separate from usable stock'}</p>}
          </article>)}</div> : <TableScroll><table><caption className="sr-only">Original batches and return quantities</caption><thead><tr>{[supply ? 'Item / original batch' : 'Medicine / original batch', supply ? 'Issued' : 'Dispensed', 'Returned', 'Net kept', 'Return now'].map(label => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>{draft.preview.rows.map(row => <tr key={row.allocation_index}><td><strong>{row.item_name || row.medicine_name}</strong><span className="cell-subtitle">{row.brand || 'No brand'} · Batch {row.batch_number}{row.manufacturer_batch ? ` · ${row.manufacturer_batch}` : ''} · {row.expiry_date ? dateOnly(row.expiry_date) : 'Expiry not recorded'}</span></td>
              <td>{row.dispensed_units}</td><td>{row.returned_units}</td><td>{row.net_units}</td><td>{row.returnable_units > 0 ? <input type="number" min="1" max={row.returnable_units} step="1" aria-label={`Return quantity for allocation ${row.allocation_index + 1}`} value={draft.quantities[row.allocation_index] || ''}
                onChange={event => update({ quantities: { ...draft.quantities, [row.allocation_index]: event.target.value } })} /> : row.eligible ? 'Fully returned' : 'Expired or unavailable'}</td></tr>)}</tbody></table></TableScroll>}
          <Field label="Return reason" required maxLength={500} value={draft.reason} onChange={event => update({ reason: event.target.value })} />
          <label className="checkbox-label"><input type="checkbox" required checked={draft.checked} onChange={event => update({ checked: event.target.checked })} />I checked these unused {supply ? 'items' : 'medicines'} and confirm they are suitable for usable stock.</label>
        </fieldset>
        <Notice>{draft.error}</Notice>{draft.reviewNote && <p role="status" className="section-note">{draft.reviewNote}</p>}{draft.uncertain && <p className="section-note">We couldn’t confirm the return was saved. Select Confirm return save before entering another return. Your entries are kept.</p>}
        <div className="form-actions">{draft.uncertain ? <Button permission="dispense:return" busy={draft.busy} disabled={draft.busy} onClick={() => submit(true)}>Confirm return save</Button> : <><Button permission="dispense:return" type="submit" busy={draft.busy} disabled={draft.busy || !draft.preview.rows.some(row => row.returnable_units > 0)}>Save return</Button><Button variant="secondary" disabled={draft.busy} onClick={reload}>Reload return details</Button></>}<Button variant="secondary" disabled={draft.busy || (supply && draft.uncertain)} onClick={onClose}>Close</Button></div>
      </form>
      {draft.preview.returns.length > 0 && <details><summary>Return history ({draft.preview.return_count})</summary>{draft.preview.return_count > 50 && <p>Showing the latest 50 returns.</p>}{draft.preview.returns.map(record => <p key={record.id}>Return {record.number} · {dateTime(record.created_at)} · {record.handler.name} · {record.items.reduce((sum, item) => sum + item.units, 0)} units · {record.reason}</p>)}</details>}
    </>}
  </RecordDialog>;
}
