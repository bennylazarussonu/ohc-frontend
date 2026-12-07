import { useEffect, useRef, useState } from 'react';
import { FileText, History } from 'lucide-react';
import { Button, Notice } from './components.jsx';
import { DataTable } from './components/ui/ohc';
import { useResource } from './hooks.js';
import { RecordDialog } from './record-dialog.jsx';
import { OPDReportDialog } from './opd-report.jsx';
import { RenewalReportDialog } from './renewal-report.jsx';
import { dateOnly } from './worker-fields.jsx';

function HistoryReport({ api, kind, id, organisation, onClose }) {
  const reportOpener = useRef(document.activeElement);
  const resource = useResource(api, `${kind === 'opd' ? '/opd' : '/id-renewals'}/${id}`);
  if (resource.loading || resource.error) return <RecordDialog title="Clinical report" onClose={onClose}>{resource.error ? <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Try report again</Button></> : <p role="status">Loading report…</p>}</RecordDialog>;
  return kind === 'opd' ? <OPDReportDialog api={api} record={resource.data} organisation={organisation} returnFocusRef={reportOpener} onClose={onClose} /> : <RenewalReportDialog api={api} record={resource.data} organisation={organisation} onClose={onClose} />;
}

export function ClinicalHistoryPanel({ api, workerId, kind, organisation, revision, compact = false, excludeRecordId }) {
  const [page, setPage] = useState(1), [report, setReport] = useState(null);
  const [expanded, setExpanded] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1100px)').matches);
  const prefix = kind === 'opd' ? '/opd' : '/id-renewals';
  const resource = useResource(api, `${prefix}/workers/${workerId}/history?page=${page}&page_size=10`);
  const reload = resource.reload;
  const lastRevision = useRef(revision);
  useEffect(() => { if (lastRevision.current !== revision) { lastRevision.current = revision; reload(); } }, [revision, reload]);
  const historyRows = (resource.data?.items || []).filter(row => row.id !== excludeRecordId);
  const historyTotal = Math.max(0, (resource.data?.total || 0) - (excludeRecordId ? 1 : 0));
  if (compact) return <><details className="opd-recent-history" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}><summary><History size={17} aria-hidden="true" />Recent history {historyTotal ? `(${historyTotal})` : ''}</summary><div className="opd-history-content"><p>Previous visits · saved reports</p>{resource.loading ? <p role="status">Loading OPD history…</p> : resource.error ? <><Notice>Unable to load OPD history: {resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Retry OPD history</Button></> : historyRows.length ? <ul>{historyRows.map(row => <li key={row.id}><span>{dateOnly(row.encounter_date || row.created_at?.slice(0,10))} · OPD {row.number}</span><strong>{row.clinical.presenting_complaint}</strong><p>{row.clinical.diagnosis || 'Diagnosis not recorded'}</p>{row.clinical.weight != null && <small>Recorded weight: {row.clinical.weight} kg</small>}<Button variant="ghost" onClick={() => setReport(row.id)}><FileText size={14} aria-hidden="true" />View report {row.number}</Button></li>)}</ul> : <p>No prior OPD records found.</p>}{historyTotal > historyRows.length && <p>Showing recent visits. Open the worker record for full history.</p>}</div></details>{report && <HistoryReport api={api} kind={kind} id={report} organisation={organisation} onClose={() => setReport(null)} />}</>;
  const columns = kind === 'opd' ? [
    { id: 'date', header: 'Date / OPD', cell: row => <>{dateOnly(row.encounter_date || row.created_at?.slice(0, 10))}<span className="cell-subtitle">OPD {row.number}</span></> },
    { id: 'complaint', header: 'Complaint / diagnosis', cell: row => <>{row.clinical.presenting_complaint}<span className="cell-subtitle">{row.clinical.diagnosis || 'Diagnosis not recorded'}</span></> },
    { id: 'doctor', header: 'Treating doctor', cell: row => row.treating_doctor?.name || 'Not recorded' },
  ] : [
    { id: 'date', header: 'Renewal date', cell: row => dateOnly(row.date_of_renewal) },
    { id: 'valid', header: 'Valid through', cell: row => dateOnly(row.valid_until) },
    { id: 'actor', header: 'Performed by', cell: row => row.handler?.name || 'Not recorded' },
  ];
  columns.push({ id: 'report', header: 'Report', cell: row => <Button variant="secondary" onClick={() => setReport(row.id)}><FileText size={15} />View report {row.number}</Button> });
  return <><DataTable caption={kind === 'opd' ? 'Worker OPD history' : 'Worker ID renewal history'} title={kind === 'opd' ? 'OPD history' : 'ID renewals'} meta="Latest record first" rows={resource.data?.items || []} columns={columns} rowKey={row => row.id} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyTitle={kind === 'opd' ? 'No OPD encounters recorded' : 'No ID renewals recorded'} emptyDescription="Saved records for this worker appear here." pagination={{ page, pageSize: 10, total: resource.data?.total || 0, onPage: setPage }} />{report && <HistoryReport api={api} kind={kind} id={report} organisation={organisation} onClose={() => setReport(null)} />}</>;
}
