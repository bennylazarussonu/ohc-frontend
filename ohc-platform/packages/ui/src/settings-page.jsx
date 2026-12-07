import { WorkspacePage } from './components/ui/ohc';

export function SettingsPage({ title, description, actions, wide = false, children }) {
  return <WorkspacePage className={`settings-page${wide ? ' settings-directory-page' : ''}`} title={title} description={description} actions={actions} wide={wide}>{children}</WorkspacePage>;
}

export function SettingsSection({ title, description, children, className = '' }) {
  return <section className={`account-settings-section ${className}`}><div className="account-section-heading"><h2>{title}</h2>{description && <p>{description}</p>}</div><div className="account-section-content">{children}</div></section>;
}
