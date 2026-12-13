import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import { Button, Field } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import './opd-compact-flow.css';

export function RenewalWordingDrawer({ open, values, templates, allowAssessment, onClose, onApply }) {
  const [draft, setDraft] = useState(values);
  const basis = useRef(JSON.stringify(values)), opener = useRef(null);
  const current = JSON.stringify(values);
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    if (basis.current !== current) { setDraft(JSON.parse(current)); basis.current = current; }
  }, [open, current]);
  const close = () => { onClose(); requestAnimationFrame(() => opener.current?.isConnected && opener.current.focus()); };
  const changeAssessment = assessment => setDraft(previous => ({ ...previous, assessment,
    remarks: assessment === 'Fit' ? previous.remarks.split('\n').filter(line => line !== templates.deferred).join('\n') : previous.remarks }));
  return createPortal(<div hidden={!open} data-renewal-wording-draft onKeyDown={event => event.stopPropagation()} onCancel={event => event.stopPropagation()}>
    <RecordDialog title="Renewal wording" description="Review wording for this examination. Apply it when ready." className="opd-wording-drawer renewal-wording-drawer" trapFocus onClose={close}
      footer={<><Button variant="secondary" onClick={close}>Close</Button><Button disabled={JSON.stringify(draft) === current} onClick={() => { onApply(draft); basis.current = JSON.stringify(draft); close(); }}>Apply wording</Button></>}>
      <div className="opd-wording-body">
        <section className="renewal-wording-section"><h3>General condition</h3><Button variant="secondary" disabled={draft.general === templates.general} onClick={() => setDraft(previous => ({ ...previous, general: templates.general }))}>Use standard wording</Button>
          <Field label="General condition wording preview" multiline rows={3} maxLength={3000} value={draft.general} onChange={event => setDraft(previous => ({ ...previous, general: event.target.value }))} />
        </section>
        <section className="renewal-wording-section"><h3>Remarks</h3><div className="worker-actions"><Button variant="secondary" disabled={draft.assessment === 'Unfit' || draft.remarks === templates.normal} onClick={() => setDraft(previous => ({ ...previous, remarks: templates.normal }))}>Normal wording</Button>
          {allowAssessment && <Button variant="secondary" onClick={() => setDraft(previous => ({ ...previous, assessment: 'Unfit', remarks: !previous.remarks.trim() || previous.remarks === templates.normal ? templates.deferred : previous.remarks.includes(templates.deferred) ? previous.remarks : previous.remarks + '\n' + templates.deferred }))}>Unfit wording</Button>}
        </div><Field label="Remarks wording preview" multiline rows={4} maxLength={5000} value={draft.remarks} onChange={event => setDraft(previous => ({ ...previous, remarks: event.target.value }))} />
        </section>
        {allowAssessment && <Field label="Assessment for this wording" value={draft.assessment} onChange={event => changeAssessment(event.target.value)}><option value="" disabled>Select assessment</option><option value="Fit">Fit — proceed after review</option><option value="Unfit">Unfit — defer renewal</option></Field>}
        {draft.assessment === 'Unfit' && <p className="section-note" role="status">Applying this draft defers renewal. Existing ID validity stays unchanged.</p>}
      </div>
    </RecordDialog>
  </div>, document.body);
}
