import type { ReactNode } from 'react';

export function FormLayout({ title, description, children, disabled = false }: { title?: ReactNode; description?: ReactNode; children: ReactNode; disabled?: boolean }) {
  return <fieldset className="ohc-form-layout" disabled={disabled} aria-label={typeof title === 'string' ? title : undefined}><legend>{title}</legend>{description && <p>{description}</p>}<div className="ohc-form-fields">{children}</div></fieldset>;
}

export function ReviewSummary({ title = 'Review', items }: { title?: ReactNode; items: ReadonlyArray<{ label: ReactNode; value: ReactNode }> }) {
  return <section className="ohc-review-summary"><h3>{title}</h3><dl>{items.map(item => <div key={String(item.label)}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl></section>;
}
