import { Check } from 'lucide-react';
import { useState } from 'react';
import { Button } from './components.jsx';

// Refresh record queues when returning to a retained workspace, without remounting editors.
export function useClinicalActivation(active) {
  const [state, setState] = useState({ active, revision: 0 });
  if (state.active !== active) setState({ active, revision: state.revision + (active ? 1 : 0) });
  return state.revision;
}

// Local navigation retains mounted editors; changing sections never discards a draft.
export function ClinicalTabs({ label, items, current, onChange }) {
  return <div className="opd-section-tabs clinical-section-tabs" role="group" aria-label={label}>{items.map(([id, text, Icon]) => <Button key={id} variant="ghost" aria-pressed={id === current} onClick={() => onChange(id)}>{Icon && <Icon size={17} aria-hidden="true" />}{text}</Button>)}</div>;
}

export function ClinicalSteps({ steps, current }) {
  return <ol className="clinical-progress" aria-label="Examination progress">{steps.map((label, index) => <li key={label} aria-current={index === current ? 'step' : undefined} className={index < current ? 'is-complete' : ''}><span aria-hidden="true">{index < current ? <Check size={13} /> : index + 1}</span>{label}</li>)}</ol>;
}

export function ClinicalStatus({ children, tone = 'neutral' }) {
  return <span className={`clinical-state clinical-state-${tone}`}>{children}</span>;
}
