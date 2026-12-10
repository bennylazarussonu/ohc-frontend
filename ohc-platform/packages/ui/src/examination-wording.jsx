import { useDraftWording } from './wording-context.jsx';
import { useRef, useState } from 'react';
import { FileCheck2 } from 'lucide-react';
import { Button, Field } from './components.jsx';
import './clinical-capture.css';

export const standardExaminationWording = 'Conscious, alert and oriented. Comfortable at rest.';

export function ExaminationWording({ name, label, defaultValue = '', maxLength = 3000, required = true }) {
  const text = useDraftWording();
  const [standard] = useState(() => text('examination.general'));
  const [value, setValue] = useState(defaultValue || standard);
  const [suggested, setSuggested] = useState(!defaultValue);
  const firstEdit = useRef(!defaultValue);
  return <div className="capture-wording"><Field name={name} label={label} multiline rows={2} maxLength={maxLength} required={required} value={value} onClick={event => { if (suggested && firstEdit.current) { event.currentTarget.select(); firstEdit.current = false; } }} onChange={event => { setValue(event.target.value); setSuggested(false); }} />
    {!suggested && <Button variant="ghost" onClick={() => { if (value && value !== standard) return; setValue(standard); setSuggested(true); }} disabled={!!value && value !== standard}><FileCheck2 size={14} aria-hidden="true" />Use standard wording</Button>}
    {suggested && <p className="section-note">Standard wording is prefilled. Change it if this examination differs.</p>}
  </div>;
}
