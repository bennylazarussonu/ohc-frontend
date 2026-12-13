import { useState } from 'react';
import { Activity, ClipboardCheck, Eye, UserRound } from 'lucide-react';
import { Button } from './components.jsx';
import './fcacc-review.css';
import './clinical-review.css';

export const reviewIcons = { worker: UserRound, observations: Activity, examination: ClipboardCheck, vision: Eye };

export function ReviewNavigation({ bodyRef, items, disabled = false, inline = false }) {
  const [active, setActive] = useState(items[0][0]);
  return <nav className="fcacc-review-nav" aria-label="Report sections">{items.map(([key, label, icon = key]) => {
    const Icon = reviewIcons[icon] || ClipboardCheck;
    return <Button key={key} variant="ghost" disabled={disabled} aria-pressed={active === key} onClick={() => {
      const body = bodyRef.current, target = body?.querySelector(`[data-review-section="${key}"]`);
      if (!target) return;
      setActive(key);
      for (let parent = target.parentElement; parent && parent !== body; parent = parent.parentElement) if (parent.tagName === 'DETAILS') parent.open = true;
      if (inline) {
        const scroller = body.closest('.content') || body;
        scroller.scrollTo({ top: scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 64, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      }
      else body.scrollTo({ top: body.scrollTop + target.getBoundingClientRect().top - body.getBoundingClientRect().top - 12, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      target.focus({ preventScroll: true });
    }}><Icon size={16} aria-hidden="true" />{label}</Button>;
  })}</nav>;
}

export function ReviewSection({ id, title, icon = id, action, children }) {
  const Icon = reviewIcons[icon] || ClipboardCheck;
  return <section className="fcacc-review-section" data-review-section={id} tabIndex={-1} aria-label={title}>
    <div className="clinical-review-section-heading"><h3><Icon size={18} aria-hidden="true" />{title}</h3>{action}</div>{children}
  </section>;
}

export function ReviewDetails({ rows }) {
  return <dl className="fcacc-review-details">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value === null || value === undefined || value === '' ? '—' : value}</dd></div>)}</dl>;
}

export function ReviewVitals({ rows }) {
  return <dl className="fcacc-review-vitals">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>;
}

export function ReviewNote({ label, children }) {
  return <div className="fcacc-review-note"><h4>{label}</h4><p>{children || '—'}</p></div>;
}

export function ReviewWorker({ worker }) {
  return <div className="fcacc-review-worker"><strong>{worker.name}</strong><span>{[worker.designation, worker.contractor_name].filter(Boolean).join(' · ')}</span></div>;
}

export function ReviewVision({ vision }) {
  if (!vision) return <p className="fcacc-review-pending">Not Done</p>;
  return <div className="fcacc-review-vision-table"><table><caption className="sr-only">Vision readings</caption><thead><tr><th scope="col">Test</th><th scope="col">Right eye</th><th scope="col">Left eye</th></tr></thead><tbody>{[['Distance · without glasses', 'far', 'wo'], ['Near · without glasses', 'near', 'wo'], ['Distance · with glasses', 'far', 'w'], ['Near · with glasses', 'near', 'w']].map(([label, distance, correction]) => <tr key={label}><th scope="row">{label}</th><td>{vision[`${distance}_right_${correction}`] || '—'}</td><td>{vision[`${distance}_left_${correction}`] || '—'}</td></tr>)}</tbody></table><ReviewDetails rows={[['Colour perception', vision.color_perception], ['Without glasses notes', vision.without_glasses_diagnosis], ['With glasses notes', vision.with_glasses_diagnosis]]} /></div>;
}
