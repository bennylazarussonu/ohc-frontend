import { useEffect, useRef, useState } from 'react';
import { Activity, ArrowLeft, Bell, Building2, ChevronDown, ClipboardList, FileText, FlaskConical, Home, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Pill, Plus, Search, Settings, ShieldCheck, Sun, KeyRound, Stethoscope, UserRound, Users, X } from 'lucide-react';
import { Avatar, Button, Notice } from './primitives.jsx';
import { isSettingsView, settingsSections, settingsTitles, workspaceHome } from './settings-navigation.js';
import { isStandalonePharmacy, pharmacyViews } from './pharmacy-navigation.js';
import './workspace-shell.css';
import { canOpenView } from './access.js';
import { ItroshMark } from './itrosh-brand.jsx';

const platformNav = [['organisations', 'Organisations', Building2]];
const moduleNav = [['ohc', 'OHC', Activity], ['laboratory', 'Laboratory', FlaskConical], ['pharmacy', 'Pharmacy', Pill], ['industry', 'Industry', Building2]];
const orgNav = [['home', 'Dashboard', Activity], ['workers', 'Workers', Users], ['fcacc', 'FCACC', ShieldCheck], ['malaria', 'Malaria Test', Stethoscope], ['pre-emp', 'Pre-Employment', ShieldCheck], ['id-renew', 'ID Renewal', ClipboardList], ['opd', 'OPD & Prescription', ClipboardList], ['dispensary', 'Dispensary', Pill]];
const titles = { alerts: 'Expiry Alerts', home: 'Dashboard', fcacc: 'FCACC', malaria: 'Malaria Test', opd: 'OPD & Prescription', dispensary: 'Dispensary', fab: 'FAB', medicines: 'Medicines', 'pre-emp': 'Pre-Employment', 'id-renew': 'ID Renewal', workers: 'Workers', notifications: 'Notifications', organisations: 'Organisations', organisation: 'Organisation', 'new-organisation': 'Organisations', doctors: 'Doctors', users: 'Staff', audit: 'Audit', profile: 'Profile' };

export function roleLabel(role) {
  return { ADMIN: 'Administrator', DOCTOR: 'Doctor', EMPLOYEE: 'Employee', SUPERADMIN: 'Superadmin' }[role] || role;
}

export function Brand({ platform = false, pharmacy = false }) {
  return <a href="?" className="brand" aria-label="ITROSH home"><span className="brand-symbol"><ItroshMark /></span><span className="brand-copy"><strong className="itrosh-wordmark">ITROSH</strong><span className="brand-subtitle">{platform ? 'Platform administration' : pharmacy ? 'Pharmacy' : 'Workforce health'}</span></span></a>;
}

function NavLink({ item, current, onNavigate, count }) {
  const [key, label, Icon, href] = item;
  return <a href={href || `?view=${key}`} aria-label={label} title={count > 0 ? `${label}: ${count} active` : label} aria-current={current === key ? 'page' : undefined} onClick={onNavigate}><Icon size={22} strokeWidth={1.65} aria-hidden="true" /><span>{label}</span>{count > 0 && <small className="nav-count" aria-hidden="true">{count}</small>}</a>;
}

export function Navigation({ audience, permissions = [], modules = ['ohc'], current, onNavigate, pharmacyMode, passwordRequired = false, backHref, access, role }) {
  if (passwordRequired) return <nav className="primary-navigation" aria-label="Main navigation"><NavLink item={['security', 'Set password', ShieldCheck]} current="security" onNavigate={onNavigate} /></nav>;
  if (isSettingsView(audience, current)) return <SettingsNavigation role={role} audience={audience} permissions={permissions} modules={modules} access={access} current={current} backHref={backHref} onNavigate={onNavigate} />;
  const standalone = audience === 'organisation' && isStandalonePharmacy({ organisation: { modules, pharmacy_mode: pharmacyMode } });
  if (standalone) {
    const icon = { 'pharmacy-overview': Home, 'pharmacy-indents': ClipboardList, 'pharmacy-quotations': FileText, 'pharmacy-orders': Building2, 'pharmacy-invoices': FileText };
    const workflow = ['pharmacy-indents'];
    const entries = ['pharmacy-overview', ...((permissions.includes('procurement:manage') || permissions.includes('procurement:read')) ? workflow : [])].filter(key => canOpenView({ access }, key));
    const requested = new URLSearchParams(location.search).get('view');
    const legacyDesk = new URLSearchParams(location.search).get('desk');
    const currentKey = current === 'pharmacy' ? (new URLSearchParams(location.search).has('indent') ? 'pharmacy-indents' : 'pharmacy-overview') : current === 'pharmacy-requests' ? `pharmacy-${legacyDesk === 'quotations' ? 'quotations' : legacyDesk === 'orders' ? 'orders' : legacyDesk === 'invoices' ? 'invoices' : 'indents'}` : requested || current;
    return <><nav className="primary-navigation pharmacy-primary-navigation" aria-label="Main navigation">{entries.map(key => <NavLink key={key} item={[key, pharmacyViews[key], icon[key]]} current={['pharmacy-quotations','pharmacy-orders','pharmacy-invoices'].includes(currentKey) ? 'pharmacy-indents' : currentKey} onNavigate={onNavigate} />)}{moduleNav.filter(([key]) => key !== 'pharmacy' && modules.includes(key)).map(item => <NavLink key={item[0]} item={item} current={current} onNavigate={onNavigate} />)}</nav><SettingsEntry onNavigate={onNavigate} /></>;
  }
  const items = (audience === 'platform' ? platformNav : orgNav).filter(() =>
    audience === 'platform' || modules.includes('ohc')).filter(([key]) => audience === 'platform' || canOpenView({ access }, key));
  const enabledModules = moduleNav.filter(([module]) => modules.includes(module) && module !== 'ohc' && !(module === 'pharmacy' && modules.includes('ohc') && pharmacyMode === 'internal'));
  return <><nav className="primary-navigation" aria-label="Main navigation">{items.length > 0 && <div className="nav-group-label">Workspace</div>}{items.map(item => <NavLink key={item[0]} item={item} current={current} onNavigate={onNavigate}  />)}{audience === 'organisation' && enabledModules.length > 0 && <><div className="nav-group-label">Available services</div>{enabledModules.map(item => <NavLink key={item[0]} item={item} current={current} onNavigate={onNavigate} />)}</>}</nav><SettingsEntry onNavigate={onNavigate} /></>;
}

function headerConfiguration({ audience, session, view }) {
  const standalone = audience === 'organisation' && isStandalonePharmacy(session);
  const modules = session.organisation?.modules || [];
  if (isSettingsView(audience, view)) return { workspace: session.organisation?.name || 'ITROSH', detail: 'Settings', page: settingsTitles[view], search: null, primary: null, links: [] };
  const module = moduleNav.find(([key]) => key === view)?.[1];
  if (audience === 'platform') return { workspace: 'Platform control', detail: 'Organisation network', page: titles[view] || 'Platform', search: { view: 'organisations', placeholder: 'Search organisations' }, primary: { label: 'Create organisation', href: '?view=new-organisation' }, links: [{ label: 'Organisations', href: '?view=organisations' }, { label: 'Audit history', href: '?view=audit' }] };
  if (standalone) {
    const page = pharmacyViews[view] || (view === 'pharmacy' ? new URLSearchParams(location.search).has('indent') ? 'OHC requests' : 'Overview' : titles[view] || 'Workspace');
    return { workspace: session.organisation.name, detail: 'OHC supply desk', page, search: null, primary: null, links: [] };
  }
  if (view === 'dispensary') return { workspace: session.organisation?.name || 'ITROSH', detail: 'OHC workspace', page: 'Dispensary', search: null, primary: null, links: [] };
  const activeModule = module || (view === 'opd' || view === 'dispensary' || view === 'workers' ? 'OHC' : null);
  const searchEnabled = modules.includes('ohc') && canOpenView(session, 'workers');
  const modeAction = view === 'laboratory' ? { label: 'Open laboratory', href: '?view=laboratory' } : view === 'industry' ? { label: 'Open industry', href: '?view=industry' } : view === 'pharmacy' ? { label: 'Open pharmacy', href: '?view=pharmacy' } : searchEnabled ? { label: 'Open workers', href: '?view=workers' } : null;
  return { workspace: session.organisation?.name || 'ITROSH', detail: activeModule ? `${activeModule} workspace` : 'Organisation workspace', page: module || titles[view] || 'Workspace', search: searchEnabled ? { view: 'workers', placeholder: 'Search workers' } : null, primary: modeAction, links: [{ label: 'Notifications', href: '?view=notifications' }, ...(modules.includes('pharmacy') ? [{ label: 'Pharmacy', href: '?view=pharmacy' }] : []), { label: 'My profile', href: '?view=profile' }] };
}

function HeaderSearch({ config }) {
  const [value, setValue] = useState('');
  if (!config) return null;
  return <form className="workspace-search" method="get" action=""><input type="hidden" name="view" value={config.view} /><Search size={17} aria-hidden="true" /><input aria-label={config.placeholder} name="search" type="search" value={value} onChange={event => setValue(event.target.value)} placeholder={config.placeholder} /><button type="submit" aria-label="Search">Search</button></form>;
}

function HeaderSettingsMenu({ role }) {
  return <details className="header-quick-actions"><summary className="button button-primary" aria-label="Settings"><Settings size={17} aria-hidden="true" /><span className="header-settings-label">Settings</span><ChevronDown size={15} aria-hidden="true" /></summary><div onClick={event => event.currentTarget.closest('details')?.removeAttribute('open')}><a href="?view=notifications">Notifications</a><a href="?view=profile">My profile</a>{['ADMIN', 'DOCTOR'].includes(role) && <a href="?view=template-wording">Template wording</a>}</div></details>;
}

export function WorkspaceHeader({ audience, session, view, notificationCount }) {
  if (session.user.must_change_password) return <header className="topbar"><div className="header-location"><span className="header-title">Set password</span></div><div className="header-actions"><strong>{session.organisation?.name || "ITROSH"}</strong></div></header>;
  const config = headerConfiguration({ audience, session, view });
  return <header className="topbar workspace-header"><div className="header-location"><a className="workspace-identity" href={workspaceHome(audience, session)} aria-label={`${config.workspace} home`}><span className="context-symbol"><ItroshMark /></span><span><strong>{config.workspace}</strong><small>{config.detail}</small></span></a><span className="workspace-divider" aria-hidden="true" /><div className="workspace-page"><span>{config.detail}</span><strong className="header-title">{config.page}</strong></div></div><div className="header-actions"><HeaderSearch config={config.search} />{notificationCount > 0 && <a className="header-attention" href="?view=notifications"><Bell size={16} aria-hidden="true" /><span>{notificationCount} need{notificationCount === 1 ? 's' : ''} attention</span></a>}{audience === 'organisation' ? <HeaderSettingsMenu role={session.user.role} /> : config.primary && <details className="header-quick-actions"><summary className="button button-primary" aria-label={config.primary.label}><Plus size={17} aria-hidden="true" /><span className="header-quick-label">{config.primary.label}</span><ChevronDown size={15} aria-hidden="true" /></summary><div><a className="header-quick-primary" href={config.primary.href}>{config.primary.label}</a>{config.links.map(link => <a key={link.href} href={link.href}>{link.label}</a>)}</div></details>}<a className="button button-icon pharmacy-notification-link" href="?view=notifications" aria-label={notificationCount > 0 ? `Notifications, ${notificationCount} unread` : 'Notifications'} title="Notifications"><Bell size={21} />{notificationCount > 0 && <span className="nav-count">{notificationCount}</span>}</a><details className="pharmacy-account-menu"><summary aria-label="Account menu"><Avatar name={session.user.name} tone="green" /></summary><div><strong>{session.user.name}</strong><a href="?view=profile">Account settings</a></div></details></div></header>;
}

function SettingsEntry({ onNavigate }) {
  return <nav className="sidebar-settings" aria-label="Settings"><NavLink item={['profile', 'Settings', Settings]} onNavigate={onNavigate} /></nav>;
}

function SettingsNavigation({ role, audience, permissions, modules, access, current, backHref, onNavigate }) {
  const icons = { profile: UserRound, security: KeyRound, appearance: Sun, organisation: Building2, users: Users, doctors: Stethoscope, audit: ClipboardList, wording: ClipboardList };
  const active = ['settings', 'pharmacy-settings'].includes(current) ? 'profile' : current;
  return <nav className="primary-navigation settings-primary-navigation" aria-label="Settings navigation">
    <a className="settings-back" href={backHref || (audience === 'platform' ? '?view=organisations' : '?view=notifications')} onClick={onNavigate} aria-label="Back to workspace" title="Back to workspace"><ArrowLeft size={20} aria-hidden="true" /><span>Back to workspace</span></a>
    <h2 className="settings-nav-title">Settings</h2>
    {settingsSections({ audience, permissions, modules, access, role }).map(section => <div className="settings-nav-group" key={section.label}><div className="nav-group-label">{section.label}</div>{section.items.map(([key, label, icon]) => <NavLink key={key} item={[key, label, icons[icon]]} current={active} onNavigate={onNavigate} />)}</div>)}
  </nav>;
}

export function Shell({ audience, session, view, onLogout, children, notificationCount, backHref }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const settingsOpen = !session.user.must_change_password && isSettingsView(audience, view);
  const wasSettings = useRef(false);
  useEffect(() => {
    if (settingsOpen || wasSettings.current) {
      const heading = document.querySelector('#main h1');
      if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
    }
    wasSettings.current = settingsOpen;
  }, [settingsOpen, view]);
  const primaryView = audience === 'platform' && ['new-organisation', 'organisation'].includes(view) ? 'organisations' : view;
  return <div className={`app-layout ${collapsed && !settingsOpen ? 'sidebar-compact' : ''} ${settingsOpen ? 'settings-workspace' : ''}`}>
    <a className="skip-link" href="#main">Skip to content</a>
    <div className="mobile-bar"><Brand platform={audience === 'platform'} pharmacy={audience === 'organisation' && isStandalonePharmacy(session)} /><Button variant="icon" onClick={() => setMenuOpen(!menuOpen)} aria-expanded={menuOpen} aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}>{menuOpen ? <X size={22} /> : <Menu size={22} />}</Button></div>
    <aside id="primary-sidebar" className={`sidebar ${menuOpen ? 'is-open' : ''}`}>
      <div className="desktop-brand"><Brand platform={audience === 'platform'} pharmacy={audience === 'organisation' && isStandalonePharmacy(session)} />{!settingsOpen && <Button variant="icon" className="collapse-navigation" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} aria-controls="primary-sidebar" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>{collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</Button>}</div>
      <Navigation role={session.user.role} access={session.access} audience={audience} passwordRequired={session.user.must_change_password} current={primaryView} permissions={session.permissions} modules={session.organisation?.modules || []} pharmacyMode={session.organisation?.pharmacy_mode} notificationCount={notificationCount} backHref={backHref || workspaceHome(audience, session)} onNavigate={() => setMenuOpen(false)} />
      <div className="sidebar-bottom"><Notice>{error}</Notice><a className="sidebar-account" href="?view=profile"><Avatar name={session.user.name} tone="green" /><div><strong>{session.user.name}</strong><span>{audience === 'organisation' && isStandalonePharmacy(session) ? 'My account · ' : ''}{roleLabel(session.user.role)}</span><small>{session.organisation?.name || 'ITROSH'}</small></div></a><Button variant="icon" className="logout-button" disabled={busy} aria-label={busy ? 'Signing out' : audience === 'organisation' ? 'Logout' : 'Sign out'} title="Sign out" onClick={async () => { setBusy(true); setError(''); try { await onLogout(); } catch (e) { setError(e.message); } finally { setBusy(false); } }}><LogOut size={19} /><span className="logout-label">{busy ? 'Signing out…' : 'Logout'}</span></Button></div>
    </aside>
    <div className="main-area"><WorkspaceHeader audience={audience} session={session} view={view} notificationCount={notificationCount} /><main id="main" className={`content ${settingsOpen ? 'content-settings' : ''}`}>{children}<footer className="app-footer">ITROSH<span>{audience === 'platform' ? 'Platform administration' : 'Your organisation workspace'}</span></footer></main></div>
  </div>;
}
