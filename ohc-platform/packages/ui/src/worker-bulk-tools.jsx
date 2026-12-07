import { useEffect, useRef, useState } from 'react';
import { userMessage } from './user-messages.js';
import { AlertCircle, CheckCircle2, Copy, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { Button, ImportReview, InlineNotice, StatusBadge } from './components/ui/ohc';
import { RecordDialog } from './record-dialog.jsx';
import { clinicalWorkerHref } from './clinical-navigation.js';
import { dateTime } from './components.jsx';

const MAX_BYTES = 5 * 1024 * 1024;
const detailFields = { fathers_name: "Father's name", dob: 'Date of birth', gender: 'Gender', phone_no: 'Phone', contractor_name: 'Agency', designation: 'Designation', date_of_joining: 'Joining date', aadhar_no: 'Aadhaar', residence: 'Residence', identification_marks: 'Identification marks', shared_phone_reason: 'Shared phone reason' };
function ResultBadge({ status }) {
  const [tone, label, Icon] = { ready: ['success', 'New worker', CheckCircle2], duplicate: ['warning', 'Excluded', Copy], error: ['error', 'Needs correction', AlertCircle] }[status];
  return <StatusBadge tone={tone}><Icon size={13} aria-hidden="true" />{label}</StatusBadge>;
}
function RowIssues({ row }) {
  return <div className="worker-import-issues">
    {row.status === 'ready' && <span>Ready to add. Existing records stay unchanged.</span>}
    {row.issues.map((issue, index) => <p key={index}><strong>{issue.field}:</strong> {userMessage(issue.message)}</p>)}
    {!!row.shared_phone_matches?.length && <div className="worker-import-matches"><strong>Shared phone — check these workers</strong>{row.shared_phone_matches.map(worker => <a key={worker.id} href={clinicalWorkerHref('workers', worker.id, 'overview')} target="_blank" rel="noreferrer">{worker.name} · Worker {worker.number}</a>)}</div>}
    {!!row.shared_phone_rows?.length && <p>Phone also used in workbook rows: {row.shared_phone_rows.join(', ')}.</p>}
    {row.values && <details className="worker-import-row-details"><summary>View worker details</summary><dl>{Object.entries(detailFields).map(([field, label]) => { const value = row.values[field]; return value && (!Array.isArray(value) || value.length > 0) ? <div key={field}><dt>{label}</dt><dd>{Array.isArray(value) ? value.join('; ') : value}</dd></div> : null; })}</dl><small>Blank optional fields stay empty. No examination or ID-validity information is imported.</small></details>}
    {!!row.matches?.length && <div className="worker-import-matches">{row.matches.map(worker => <div key={worker.id}><a href={clinicalWorkerHref('workers', worker.id, 'overview')}>{worker.name}</a><small>{worker.employee_id || `Worker ${worker.number}`}</small></div>)}{row.match_count > row.matches.length && <small>{row.match_count - row.matches.length} more possible matches.</small>}</div>}
  </div>;
}

export function WorkerBulkTools({ api, onImported }) {
  const [open, setOpen] = useState(false), [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null), [receipt, setReceipt] = useState(null), [already, setAlready] = useState(false);
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [needsReview, setNeedsReview] = useState(false);
  const alive = useRef(true), controller = useRef(null), sequence = useRef(0), key = useRef(crypto.randomUUID()), saving = useRef(false);
  const reported = useRef(new Set());
  useEffect(() => { alive.current = true; return () => { alive.current = false; sequence.current += 1; controller.current?.abort(); }; }, []);
  const operation = () => {
    controller.current?.abort(); controller.current = new AbortController();
    return { number: ++sequence.current, version: api.sessionVersion, signal: controller.current.signal };
  };
  const current = request => alive.current && request.number === sequence.current && request.version === api.sessionVersion && !request.signal.aborted;
  const completed = (value, repeated = false) => {
    setReceipt(value); setAlready(repeated); setPreview(null); setError('');
    if (!reported.current.has(value.id)) { reported.current.add(value.id); onImported(value); }
  };
  const choose = value => {
    sequence.current += 1; controller.current?.abort();
    setFile(value || null); setPreview(null); setReceipt(null); setAlready(false); setNeedsReview(false); setBusy(''); setError(''); key.current = crypto.randomUUID();
    if (value && (!/\.(xlsx|xls)$/i.test(value.name) || value.size > MAX_BYTES)) setError('Choose an .xlsx or .xls workbook no larger than 5 MB.');
  };
  const close = () => { if (saving.current) return; sequence.current += 1; controller.current?.abort(); setBusy(''); setOpen(false); };
  const download = async (path, filename) => {
    if (busy) return;
    const request = operation(); setBusy('download'); setError('');
    try {
      const blob = await api.request(path, { responseType: 'blob', signal: request.signal });
      if (!current(request)) return;
      const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) { if (current(request) && failure.name !== 'AbortError') setError(failure.message); }
    finally { if (current(request)) setBusy(''); }
  };
  const review = async () => {
    if (!file || busy || file.size > MAX_BYTES || !/\.(xlsx|xls)$/i.test(file.name)) return;
    const request = operation(); setBusy('preview'); setError(''); setNeedsReview(true);
    try {
      const data = await api.upload('/worker-imports/preview', file, { signal: request.signal });
      if (!current(request)) return;
      key.current = crypto.randomUUID();
      if (data.status === 'completed') completed(data.receipt, true);
      else { setPreview(data); setReceipt(null); setNeedsReview(false); }
    } catch (failure) { if (current(request) && failure.name !== 'AbortError') setError(failure.message); }
    finally { if (current(request)) setBusy(''); }
  };
  const confirm = async () => {
    if (saving.current || busy || needsReview || !preview?.can_confirm) return;
    const request = operation(); saving.current = true; setBusy('confirm'); setError('');
    try {
      const value = await api.post(`/worker-imports/${preview.id}/confirm`, { preview_digest: preview.preview_digest, request_key: key.current }, { signal: request.signal });
      if (current(request)) completed(value);
    } catch (failure) {
      if (current(request) && failure.name !== 'AbortError') { setError(failure.message); if ([404, 409, 410, 422].includes(failure.status)) setNeedsReview(true); }
    } finally { saving.current = false; if (current(request)) setBusy(''); }
  };
  const columns = [
    { id: 'row', header: 'Row', cell: row => row.row },
    { id: 'worker', header: 'Worker / employee ID', cell: row => <><strong>{row.name || 'Name missing'}</strong><span className="cell-subtitle">{row.employee_id || 'Employee ID not provided'}</span>{row.contractor && <span className="cell-subtitle">{row.contractor}</span>}</> },
    { id: 'status', header: 'Result', cell: row => <ResultBadge status={row.status} /> },
    { id: 'issues', header: 'Review details', cell: row => <RowIssues row={row} /> },
  ];
  const newCount = preview?.counts.ready || 0;
  return <>
    <Button variant="secondary" aria-label="Upload workers" onClick={() => setOpen(true)}><Upload size={17} aria-hidden="true" />Upload</Button>
    {open && <RecordDialog title="Upload workers" description="Add new workers from a reviewed workbook." wide trapFocus busy={busy === 'confirm'} onClose={close} className="worker-import-dialog" footer={<>
      <span className="worker-import-footer-note">{receipt ? 'Saved to the Workers register.' : preview ? `${newCount} new · ${preview.counts.duplicate} excluded · ${preview.counts.error} with errors` : 'Nothing is added until you confirm.'}</span>
      <div className="worker-import-footer-actions"><Button variant="secondary" disabled={busy === 'confirm'} onClick={close}>{receipt ? 'Done' : 'Close'}</Button>
        {!receipt && (!preview || needsReview) && <Button disabled={!file || !!busy || file.size > MAX_BYTES || !/\.(xlsx|xls)$/i.test(file.name)} onClick={review}>{busy === 'preview' ? 'Checking workbook…' : needsReview ? 'Check workbook again' : 'Review workbook'}</Button>}
        {preview && <Button disabled={!!busy || !preview.can_confirm || needsReview} onClick={confirm}>{busy === 'confirm' ? 'Adding workers…' : `Confirm ${newCount} new worker${newCount === 1 ? '' : 's'}`}</Button>}
      </div>
    </>}>
      <div className="worker-import-body">
        <ol className="worker-import-steps" aria-label="Upload steps">{['Template & file', 'Review', 'Confirmation'].map((label, index) => <li key={label} aria-current={(receipt ? 2 : preview ? 1 : 0) === index ? 'step' : undefined}><span>{index + 1}</span>{label}</li>)}</ol>
        {!receipt && <section className="worker-import-file"><details open={!preview}><summary hidden={!preview}><FileSpreadsheet size={18} aria-hidden="true" /><span>{file?.name}<small>Change file or download template</small></span></summary><div className="worker-import-template"><FileSpreadsheet size={22} aria-hidden="true" /><div><h3>Start with the upload template</h3><p>Name is required. Employee ID is recommended. Up to 1,000 workers · 5 MB.</p></div><Button variant="secondary" disabled={!!busy} onClick={() => download('/worker-imports/template', 'workers-upload-v1.xlsx')}><Download size={16} aria-hidden="true" />Download template</Button></div>
          <label className="worker-import-file-input"><span>Workers workbook</span><input aria-label="Workers workbook" type="file" accept=".xlsx,.xls" disabled={busy === 'confirm'} onChange={event => choose(event.target.files?.[0])} /></label>
          {file && <p className="worker-import-filename">Selected: {file.name}</p>}
          <p className="section-note">Dates: YYYY-MM-DD. Gender: Male, Female or Other. Keep identifiers as text. Separate identification marks with semicolons.</p>
          <small>Only new workers are added. Possible matches are excluded; no existing record is overwritten. Names alone do not establish a duplicate identity.</small>
        </details></section>}
        <InlineNotice>{error}</InlineNotice>
        {preview && <><div className="worker-import-summary" role="status"><strong>{preview.counts.ready} new worker{preview.counts.ready === 1 ? '' : 's'} ready</strong><span>{preview.counts.duplicate} excluded duplicate{preview.counts.duplicate === 1 ? '' : 's'} · {preview.counts.error} {preview.counts.error === 1 ? 'row needs' : 'rows need'} correction</span></div>
          {preview.counts.error > 0 && <p className="worker-import-guidance">Correct all errors in your workbook and choose the corrected file before confirming. Existing matches and repeated identities remain excluded.</p>}
          {(preview.counts.error > 0 || preview.counts.duplicate > 0) && <Button variant="secondary" disabled={!!busy} onClick={() => download(`/worker-imports/${preview.id}/errors.xlsx`, 'workers-upload-review.xlsx')}><Download size={16} aria-hidden="true" />Download issues</Button>}
          <ImportReview key={preview.id} counts={preview.counts} rows={preview.rows} columns={columns} renderMobileRow={row => <><header><div><small>Source row {row.row}</small><h3>{row.name || 'Name missing'}</h3></div><ResultBadge status={row.status} /></header><p className="worker-import-mobile-identity">{row.employee_id || 'Employee ID not provided'}{row.contractor ? ` · ${row.contractor}` : ''}</p><RowIssues row={row} /></>} />
          <p className="worker-import-expiry">Review expires {dateTime(preview.expires_at)}. The register is checked again when you confirm.</p>
        </>}
        {receipt && <section className="worker-import-complete"><CheckCircle2 size={30} aria-hidden="true" /><h3>{already ? 'Already imported' : 'Workers added'}</h3><strong>{receipt.reference}</strong><p>{receipt.imported_count} new worker{receipt.imported_count === 1 ? '' : 's'} added · {receipt.excluded_count} excluded.</p><small>{receipt.handler.name} · {dateTime(receipt.recorded_at)}</small><ul>{receipt.workers.map(worker => <li key={worker.id}><a href={clinicalWorkerHref('workers', worker.id, 'overview')}>{worker.name}</a><span>{worker.employee_id || `Worker ${worker.number}`}</span></li>)}</ul><p>Existing workers, examinations and ID validity remain unchanged.</p><Button variant="secondary" onClick={() => choose(null)}>Upload another workbook</Button></section>}
      </div>
    </RecordDialog>}
  </>;
}
