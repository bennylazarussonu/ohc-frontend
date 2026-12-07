import { ClinicalTabs } from './clinical-workflow.jsx';
import './compact-clinical.css';

// The heading and section controls share a row; editors remain owned by their pages.
export function CompactClinicalHeader({ title, icon: Icon, label, items, current, onChange }) {
  return <header className="compact-clinical-header"><h1>{Icon && <Icon size={20} aria-hidden="true" />}{title}</h1><ClinicalTabs label={label} items={items} current={current} onChange={onChange} /></header>;
}
