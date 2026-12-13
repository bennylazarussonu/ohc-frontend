import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState } from 'react';
import { ClipboardPlus } from 'lucide-react';
import { Button, Field } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import './opd-compact-flow.css';
import './field-wording.css';

export function FieldWording({ label, value, onChange, onApplied, shortcuts = [], contextKey = '', wordingHint, editable = true, disabled = false, ...props }) {
  const id = useId(), root = useRef(null), opener = useRef(null);
  const [open, setOpen] = useState(false), [draft, setDraft] = useState(value);
  const current = JSON.stringify([value, contextKey]), basis = useRef(current);
  useEffect(() => {
    if (!open) return;
    if (basis.current !== current) { setDraft(value); basis.current = current; }
  }, [open, current, value]);
  useEffect(() => {
    if (!open) return;
    const observer = new MutationObserver(() => { if (root.current?.closest('[hidden]')) setOpen(false); });
    for (let node = root.current; node; node = node.parentElement) observer.observe(node, { attributes: true, attributeFilter: ['hidden'] });
    return () => observer.disconnect();
  }, [open]);
  const close = () => { setOpen(false); requestAnimationFrame(() => opener.current?.isConnected && opener.current.focus()); };
  return <div ref={root} className="field-wording">
    <Field {...props} label={label} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} />
    {editable && <Button variant="icon" className="field-wording-toggle" data-clinical-wording-toggle aria-label={`${label} wording shortcuts`} title={`${label} wording shortcuts`} aria-controls={id} aria-expanded={open} disabled={disabled} onClick={event => { opener.current = event.currentTarget; setOpen(true); }}><ClipboardPlus size={17} aria-hidden="true" /></Button>}
    {editable && createPortal(<div id={id} hidden={!open} data-clinical-wording-draft onKeyDown={event => event.stopPropagation()} onCancel={event => event.stopPropagation()}>
      <RecordDialog title={`${label} wording`} description="Review wording, then apply it to this field only." className="opd-wording-drawer field-wording-drawer" trapFocus onClose={close}
        footer={<><Button variant="secondary" onClick={close}>Close</Button><Button disabled={disabled || draft === value} onClick={() => { onChange(draft); onApplied?.(); basis.current = JSON.stringify([draft, contextKey]); close(); }}>Apply wording</Button></>}>
        <div className="opd-wording-body"><div className="field-wording-choices">{shortcuts.filter(item => item.value).map(item => <Button key={item.label} variant="secondary" disabled={disabled || item.disabled || draft === item.value} onClick={() => setDraft(item.value)}>{item.label}</Button>)}</div>
          {wordingHint && <p className="section-note">{wordingHint}</p>}
          <Field label={`${label} wording preview`} multiline rows={6} maxLength={props.maxLength} value={draft} disabled={disabled} onChange={event => setDraft(event.target.value)} />
        </div>
      </RecordDialog>
    </div>, document.body)}
  </div>;
}
