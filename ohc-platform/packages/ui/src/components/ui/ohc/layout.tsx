import { clsx } from 'clsx';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';

export function AppPage({ className, ...props }: ComponentPropsWithoutRef<'main'>) {
  return <main className={clsx('ohc-app-page', className)} {...props} />;
}

export function PageHeader({ title, description, actions, icon, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; icon?: ReactNode; className?: string }) {
  return <header className={clsx('ohc-page-header', className)}><div><div className="ohc-page-title">{icon && <span aria-hidden="true">{icon}</span>}<h1>{title}</h1></div>{description && <p>{description}</p>}</div>{actions && <div className="ohc-page-actions">{actions}</div>}</header>;
}

export function WorkspacePage({ title, description, actions, icon, wide = false, className, children }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; icon?: ReactNode; wide?: boolean; className?: string; children: ReactNode }) {
  return <div className={clsx('workspace-page-frame', wide && 'workspace-page-wide', className)}><PageHeader title={title} description={description} actions={actions} icon={icon} />{children}</div>;
}

export function ActionGroup({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div className={clsx('ohc-action-group', className)} {...props} />;
}

export function Surface({ className, ...props }: ComponentPropsWithoutRef<'section'>) {
  return <section className={clsx('ohc-surface', className)} {...props} />;
}

export function Section({ title, description, action, children, className }: { title?: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={clsx('ohc-section', className)}>{(title || action) && <header className="ohc-section-header"><div>{title && <h2>{title}</h2>}{description && <p>{description}</p>}</div>{action}</header>}{children}</section>;
}

export function FilterBar({ className, density = 'comfortable', ...props }: ComponentPropsWithoutRef<'div'> & { density?: 'comfortable' | 'compact' }) {
  return <div className={clsx('ohc-filter-bar', density === 'compact' && 'ohc-filter-bar-compact', className)} {...props} />;
}
