import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { Button } from './controls';

export function InlineNotice({ tone = 'error', children }: { tone?: 'error' | 'success' | 'info'; children?: ReactNode }) {
  if (!children) return null;
  return <div className={clsx('notice', tone === 'success' && 'notice-success', tone === 'info' && 'ohc-notice-info')} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}

export function LoadingState({ label = 'Loading' }: { label?: string }) {
  return <div className="ohc-resource-state" role="status" aria-label={label}><span className="ohc-loading-dot" aria-hidden="true" />{label}</div>;
}

export function EmptyState({ title, description, action }: { title: ReactNode; description?: ReactNode; action?: ReactNode }) {
  return <div className="ohc-resource-state ohc-empty-state"><h3>{title}</h3>{description && <p>{description}</p>}{action && <div>{action}</div>}</div>;
}

export function ErrorState({ message, onRetry }: { message: ReactNode; onRetry?: () => void }) {
  return <div className="ohc-resource-state" role="alert"><p>{message}</p>{onRetry && <Button variant="secondary" onClick={onRetry}>Try again</Button>}</div>;
}

export function SuccessMessage({ children }: { children?: ReactNode }) {
  return <InlineNotice tone="success">{children}</InlineNotice>;
}
