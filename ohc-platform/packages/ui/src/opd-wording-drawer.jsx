import { useEffect, useRef, useState } from 'react';
import { FrequentWordings } from './frequent-wordings.jsx';
import { useDraftFrequentWordings } from './wording-context.jsx';
import { Field } from './components.jsx';
import { Button } from './components/ui/ohc';
import { RecordDialog } from './record-dialog.jsx';
import { OHCConsultationFields } from './ohc-consultation-shortcuts.jsx';

export function OPDWordingDrawer({ id, api, session, open, field, value, onClose, onApply }) {
  const library = useDraftFrequentWordings(), preview = useRef(null);
  const [draft, setDraft] = useState(value);
  const basis = useRef(value), opener = useRef(null);
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    if (basis.current !== value) { setDraft(value); basis.current = value; }
  }, [open, value]);
  const close = () => { onClose(); requestAnimationFrame(() => opener.current?.isConnected && opener.current.focus()); };
  const title = field === 'complaint' ? 'Complaint wording' : 'Diagnosis wording';
  return <div id={id} hidden={!open} onKeyDown={event => event.stopPropagation()}><RecordDialog title={title} description={`Build and review ${field} wording, then apply it to this field.`} className="opd-wording-drawer" trapFocus onClose={close}
    footer={<><Button variant="secondary" onClick={close}>Close</Button><Button disabled={draft === value} onClick={() => { onApply(draft); basis.current = draft; close(); }}>Apply wording</Button></>}>
    <div className="opd-wording-body"><div ref={preview}><Field label={`${field === 'complaint' ? 'Complaint' : 'Diagnosis'} wording preview`} multiline rows={4} maxLength={10000} value={draft} onChange={event => setDraft(event.target.value)} /></div>
      <FrequentWordings library={library} wordingKey={field === 'complaint' ? 'opd.presenting_complaint' : 'opd.diagnosis'} value={draft} onSelect={text => { setDraft(text); preview.current?.scrollIntoView?.({ block: 'nearest' }); }} />
      <OHCConsultationFields showPreview={false} api={api} session={session} scope={field} complaint={field === 'complaint' ? draft : ''} diagnosis={field === 'diagnosis' ? draft : ''}
      onComplaintChange={setDraft} onDiagnosisChange={setDraft}
      disabled={!open} suggestions={false} complaintLabel="Complaint wording preview" diagnosisLabel="Diagnosis wording preview" /></div>
  </RecordDialog></div>;
}
