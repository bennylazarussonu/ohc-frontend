import { Archive, RotateCcw } from 'lucide-react';
import { Button, Field, Loading, Notice, StatusBadge, TableScroll } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { useResource } from './hooks.js';
import { boxCode } from './fab-box-details.jsx';
import { inspectionDate } from './fab-directory.jsx';

export function FABLifecycleDialog({zone,value,onChange,onClose,onConfirm,blocked,busy,feedback}) {
  const restoring=value.action==='restore';
  return <RecordDialog title={restoring?'Restore box':'Archive box'} className="fab-lifecycle-dialog" busy={blocked} onClose={onClose}><form onSubmit={event=>{event.preventDefault();onConfirm();}}><p><strong>{boxCode(zone)} · {zone.zone_name}</strong></p><p>{restoring?'Return this box to the Active list using its existing ID, stock and assignment.':'Move this box to Archived. Its stock, holder, unique ID and full history are kept; no stock is returned to the store.'}</p><Field label={restoring?'Restore reason':'Archive reason'} multiline rows={2} required minLength={5} maxLength={1000} disabled={blocked} value={value.reason} onChange={event=>onChange({...value,reason:event.target.value})}/>{feedback}<div className="worker-actions"><Button variant="secondary" disabled={blocked} onClick={onClose}>Cancel</Button><Button permission="fab:manage" type="submit" busy={busy} disabled={blocked||value.reason.trim().length<5}>{restoring?<RotateCcw size={16}/>:<Archive size={16}/ >}{restoring?'Restore box':'Archive box'}</Button></div></form></RecordDialog>;
}

export function FABLifecycleHistory({api,zoneId}) {
 const resource=useResource(api,`/fab/zones/${zoneId}/lifecycle`);
 return resource.loading?<Loading/>:resource.error?<><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Retry status history</Button></>:resource.data.items.length?<div className="fab-lifecycle-history">{resource.data.items.map(row=><div key={row.id}><strong>{row.action==='box_archived'?'Archived':'Restored'} · {inspectionDate(row.at)}</strong><span>{row.by.name} · {row.reason}</span></div>)}</div>:<p>No archive or restore history.</p>;
}

export function FABArchivedBox({api,data,blocked,onRestore,onHistory,onHandovers}) {
 const zone=data.zone;
 return <section className="surface-panel fab-archived-box"><div className="section-heading"><div><h2>{boxCode(zone)} · {zone.zone_name}</h2><p><StatusBadge>Archived</StatusBadge> {inspectionDate(zone.archived_at)} · {zone.archive_reason}</p></div>{onRestore&&<Button permission="fab:manage" disabled={blocked} onClick={onRestore}><RotateCcw size={16}/>Restore box</Button>}</div><p className="section-note">This box is inactive. Stock and history are retained. Restore it before recording new activity.</p><p>{zone.location || 'Location not recorded'} · {zone.holder_name || zone.custodian?.name || 'Holder not assigned'}{zone.holder_phone&&` · ${zone.holder_phone}`}</p><div className="form-actions"><Button variant="secondary" onClick={onHistory}>Box history</Button><Button variant="secondary" onClick={onHandovers}>Handover history</Button></div><TableScroll><table><thead><tr><th>Item</th><th>Target</th><th>In box</th></tr></thead><tbody>{data.inventory.map(row=><tr key={row.template_id}><td>{row.medicine_name}</td><td>{row.required_quantity}</td><td>{row.current_quantity}</td></tr>)}</tbody></table></TableScroll><h3>Status history</h3><FABLifecycleHistory api={api} zoneId={zone.id}/></section>;
}
