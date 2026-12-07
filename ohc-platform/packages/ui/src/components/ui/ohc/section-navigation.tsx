import { useId, type ReactNode } from 'react';
import { navigate } from '../../../navigation.js';

type NavigationItem = { id: string; label: string; href?: string; icon?: ReactNode; count?: number; amount?: string; disabled?: boolean; hint?: string };

/** Native links retain browser Back, modified clicks and open-in-new-tab. */
export function SectionNavigation({ label, items, currentId }: { label: string; items: NavigationItem[]; currentId: string }) {
  const id = useId();
  return <nav className="ohc-section-navigation" aria-label={label}>
    <div className="ohc-section-links">{items.map(item => item.disabled ?
      <span key={item.id} className="ohc-section-link" aria-disabled="true" title={item.hint}>{item.icon}<span>{item.label}</span>{item.hint && <small>{item.hint}</small>}</span> :
      <a key={item.id} className="ohc-section-link" href={item.href} aria-current={item.id === currentId ? 'page' : undefined}>{item.icon}<span>{item.label}</span>{item.count !== undefined && <small aria-label={`${item.count} pending approvals`}>{item.count}</small>}{item.amount && <small className="ohc-section-amount">{item.amount}</small>}</a>)}</div>
    <div className="ohc-section-picker"><label htmlFor={id}>{label}</label><select id={id} value={currentId} onChange={event => { const item = items.find(item => item.id === event.target.value); if (item?.href && !item.disabled) navigate(item.href); }}>
      {items.map(item => <option key={item.id} value={item.id} disabled={item.disabled}>{item.label}{item.count !== undefined ? ` (${item.count})` : ''}{item.amount ? ` · ${item.amount}` : ''}{item.hint ? ` — ${item.hint}` : ''}</option>)}
    </select></div>
  </nav>;
}
