import { useEffect, useRef, useState } from 'react';
import { Button } from './components/ui/ohc';
import { RecordDialog } from './record-dialog.jsx';
import { OHCConsultationFields } from './ohc-consultation-shortcuts.jsx';

export function OPDWordingDrawer({ id, api, session, open, complaint, diagnosis, onClose, onApply }) {
  const [draft, setDraft] = useState({ complaint, diagnosis });
  const basis = useRef({ complaint, diagnosis }), opener = useRef(null);
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    if (basis.current.complaint !== complaint || basis.current.diagnosis !== diagnosis) {
      setDraft({ complaint, diagnosis }); basis.current = { complaint, diagnosis };
    }
  }, [open, complaint, diagnosis]);
  const close = () => { onClose(); requestAnimationFrame(() => opener.current?.isConnected && opener.current.focus()); };
  return <div id={id} hidden={!open}><RecordDialog title="Wording shortcuts" description="Build and review your wording, then apply it to this consultation." className="opd-wording-drawer" trapFocus onClose={close}
    footer={<><Button variant="secondary" onClick={close}>Close</Button><Button disabled={draft.complaint === complaint && draft.diagnosis === diagnosis} onClick={() => { onApply(draft); basis.current = draft; close(); }}>Apply wording</Button></>}>
    <div className="opd-wording-body"><OHCConsultationFields api={api} session={session} complaint={draft.complaint} diagnosis={draft.diagnosis}
      onComplaintChange={value => setDraft(previous => ({ ...previous, complaint: value }))}
      onDiagnosisChange={value => setDraft(previous => ({ ...previous, diagnosis: value }))}
      disabled={!open} suggestions={false} complaintLabel="Complaint wording preview" diagnosisLabel="Diagnosis wording preview" /></div>
  </RecordDialog></div>;
}
