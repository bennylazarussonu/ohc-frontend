import { useEffect, useRef } from 'react';
import { ClinicalTabs } from './clinical-workflow.jsx';
import './clinical-module.css';

export function ClinicalModuleHeader({ title, icon: Icon, items, current, onChange }) {
  const header = useRef(null);
  useEffect(() => {
    const row = header.current?.querySelector('[role="group"]');
    if (!row) return;
    const revealSelected = () => {
      const selected = row.querySelector('[aria-pressed="true"]');
      if (!selected) return;
      const container = row.getBoundingClientRect(), button = selected.getBoundingClientRect();
      if (button.left < container.left) row.scrollLeft -= container.left - button.left;
      else if (button.right > container.right) row.scrollLeft += button.right - container.right;
    };
    revealSelected();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(revealSelected);
    observer.observe(row);
    return () => observer.disconnect();
  }, [current]);
  return <header ref={header} className="clinical-module-header"><h1><Icon size={22} aria-hidden="true" />{title}</h1><ClinicalTabs label={`${title} sections`} items={items} current={current} onChange={onChange} /><select className="clinical-module-section-select" aria-label={`${title} section`} value={current} onChange={event => onChange(event.target.value)}>{items.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></header>;
}
