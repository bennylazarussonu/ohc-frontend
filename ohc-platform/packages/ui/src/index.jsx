import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ApiClient } from './api.js';
import { Brand, Button, Loading, Notice, Shell, moduleNames } from './components.jsx';
import { AccessDenied, AuditPage, OrganisationManagePage, OrganisationPage, OrganisationsPage, ProfilePage, SecurityPage, AppearancePage, UsersPage } from './pages.jsx';
import { ThemeProvider } from './theme.jsx';
import { NotificationsPage, useNotificationCount } from './notifications.jsx';
import { DoctorsPage } from './doctors.jsx';
import { ClinicalWorkspace, clinicalViews } from './clinical-workspace.jsx';
import { FCACCPage } from './fcacc.jsx';
import { MalariaPage } from './malaria.jsx';
import { DispensaryWorkspace } from './dispensary-workspace/index.jsx';
import { isDispensaryRoute } from './dispensary-workspace/navigation.js';
import { internalGetForm, internalLink } from './navigation.js';
import { ModuleWorkspacePage } from './module-workspaces.jsx';
import { PharmacyInboxNotice } from './pharmacy-inbox.jsx';
import { isStandalonePharmacy, pharmacyViews } from './pharmacy-navigation.js';
import { isSettingsView, resolveWorkspaceSearch, workspaceHome } from './settings-navigation.js';
import { canAccess, canOpenView } from './access.js';
import { AccessProvider } from './access-context.jsx';
import { WordingProvider } from './wording-context.jsx';
import { TemplateWordingSettings } from './template-wording-settings.jsx';

const commonViews = new Set(['profile', 'security', 'appearance', 'notifications', 'users', 'organisation', 'audit', 'template-wording']);
const sessionIdentity = session => JSON.stringify([session.user.id, session.organisation?.id || null, session.user.role]);

const DashboardPage = lazy(() => import('./dashboard.jsx').then(module => ({ default: module.DashboardPage })));
const PharmacyPage = lazy(() => import('./pharmacy.jsx').then(module => ({ default: module.PharmacyPage })));
const Login = lazy(() => import('./components/ui/login-form'));

function Application({ audience }) {
  const api = useMemo(() => new ApiClient(audience), [audience]);
  const [session, setSession] = useState(null); const [loading, setLoading] = useState(true);
  const [error, setError] = useState(''); const [loginMessage, setLoginMessage] = useState('');
  const sessionRef = useRef(null);
  useEffect(() => {
    let active = true;
    const unsubscribe = api.subscribeUnauthorized(() => {
      if (!active) return;
      if (sessionRef.current) setLoginMessage('Your session has ended. Please sign in again.');
      api.invalidateSessionRequests();
      sessionRef.current = null; setSession(null);
    });
    api.request('/auth/me').then(data => { if (active) { sessionRef.current = data; setSession(data); } }).catch(e => {
      if (active && e.status !== 401) setError(e.message);
    }).finally(() => { if (active) setLoading(false); });
    let recheckSequence = 0;
    const recheck = () => {
      if (!sessionRef.current || document.visibilityState === 'hidden') return;
      const sessionVersion = api.sessionVersion;
      const sequence = ++recheckSequence;
      api.request('/auth/me').then(data => {
        if (active && sessionRef.current && sessionVersion === api.sessionVersion && sequence === recheckSequence) {
          if (sessionIdentity(data) !== sessionIdentity(sessionRef.current)) api.invalidateSessionRequests();
          if (data.organisation?.id === sessionRef.current.organisation?.id && data.organisation?.branding_version !== sessionRef.current.organisation?.branding_version) api.notifyBrandingChanged({ organisation_id: data.organisation.id, organisation: data.organisation });
          sessionRef.current = data; setSession(data);
        }
      }).catch(() => { /* Unauthorized events handle revoked sessions; temporary errors retain the current screen. */ });
    };
    const unsubscribeAccess = api.subscribeAccessChanged(recheck);
    const unsubscribeBranding = api.subscribeBrandingChanged(change => {
      const current = sessionRef.current;
      if (!active || !current?.organisation?.id || current.organisation.id !== change.organisation_id) return;
      if (!change.organisation) { recheck(); return; }
      ++recheckSequence;
      const updated = { ...current, organisation: change.organisation };
      sessionRef.current = updated; setSession(updated);
    });
    const refreshInterval = window.setInterval(recheck, 30000);
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('online', recheck);
    return () => { active = false; unsubscribe(); unsubscribeAccess(); unsubscribeBranding(); window.clearInterval(refreshInterval); window.removeEventListener('focus', recheck); document.removeEventListener('visibilitychange', recheck); window.removeEventListener('online', recheck); };
  }, [api]);
  if (loading) return <div className="startup"><Brand platform={audience === 'platform'} /><Loading /></div>;
  const clearPage = () => window.history.replaceState({}, '', location.pathname);
  if (!session) return <><Suspense fallback={<div className="startup"><Brand platform={audience === 'platform'} /><Loading /></div>}><Login audience={audience} initialMessage={loginMessage} onLogin={async (username, password) => { api.invalidateSessionRequests(); const data = await api.post('/auth/login', { username, password }); clearPage(); setError(''); setLoginMessage(''); sessionRef.current = data; setSession(data); }} /></Suspense>{error && <div className="connection-error"><Notice>{error}</Notice><Button variant="secondary" onClick={() => location.reload()}>Reconnect</Button></div>}</>;
  const logout = async () => { api.invalidateSessionRequests(); await api.post('/auth/logout', {}); clearPage(); sessionRef.current = null; setSession(null); setLoginMessage('You have logged out.'); };
  const changed = () => { api.invalidateSessionRequests(); clearPage(); sessionRef.current = null; setSession(null); setLoginMessage('Password updated. Sign in with your new password.'); };
  return <Workspace key={sessionIdentity(session)} audience={audience} api={api} session={session} onLogout={logout} onChanged={changed} />;
}

function Workspace({ audience, api, session, onLogout, onChanged }) {
  const [clinicalVisited, setClinicalVisited] = useState(false);
  const [route, setRoute] = useState(() => ({ search: location.search, serial: 0, dispensaryVisited: isDispensaryRoute(resolveWorkspaceSearch(audience, session, location.search), session), workspaceHref: isSettingsView(audience, new URLSearchParams(location.search).get('view')) ? workspaceHome(audience, session) : location.search || workspaceHome(audience, session) }));
  useEffect(() => {
    const update = () => setRoute(previous => ({ search: location.search, serial: previous.serial + 1, dispensaryVisited: previous.dispensaryVisited || isDispensaryRoute(resolveWorkspaceSearch(audience, session, location.search), session), workspaceHref: isSettingsView(audience, new URLSearchParams(location.search).get('view')) ? previous.workspaceHref : location.search || previous.workspaceHref }));
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, [audience, session]);
  useEffect(() => {
    if (session.user.must_change_password && location.search !== '?view=security') {
      window.history.replaceState({}, '', `${location.pathname}?view=security`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }, [session.user.must_change_password, route.search]);
  const [notificationVersion, setNotificationVersion] = useState(0);
  const notificationCount = useNotificationCount(api, audience === 'organisation' && !session.user.must_change_password, session.user.id, notificationVersion);
  const effectiveSearch = resolveWorkspaceSearch(audience, session, route.search);
  const requested = new URLSearchParams(effectiveSearch).get('view');
  const standalonePharmacy = audience === 'organisation' && isStandalonePharmacy(session);
  const view = session.user.must_change_password ? 'security' : ['settings', 'pharmacy-settings'].includes(requested) ? 'profile' : requested || new URLSearchParams(workspaceHome(audience, session)).get('view');
  const profile = <ProfilePage session={session} />;
  let content;
  if (view === 'profile') content = profile;
  else if (view === 'security') content = <SecurityPage session={session} api={api} onChanged={onChanged} />;
  else if (view === 'appearance') content = <AppearancePage />;
  else if (audience === 'organisation' && view === 'template-wording') content = ['ADMIN', 'DOCTOR'].includes(session.user.role) ? <TemplateWordingSettings api={api} session={session} /> : <AccessDenied />;
  else if (audience === 'platform') content = ({ organisations: <OrganisationsPage api={api} />, 'new-organisation': <OrganisationsPage api={api} initialCreateOpen />, organisation: <OrganisationManagePage api={api} />, audit: <AuditPage api={api} audience={audience} /> })[view] || <AccessDenied />;
  else content = ({ notifications: <NotificationsPage session={session} api={api} onChanged={() => setNotificationVersion(v => v + 1)} />, home: <Suspense fallback={<Loading />}><DashboardPage api={api} session={session} /></Suspense>, organisation: <OrganisationPage session={session} api={api} />, doctors: canAccess(session, 'doctors:manage', session.permissions.includes('users:manage')) ? <DoctorsPage api={api} session={session} /> : <AccessDenied />, users: session.permissions.includes('users:manage') ? <UsersPage api={api} session={session} /> : <AccessDenied />, audit: session.permissions.includes('audit:read') ? <AuditPage api={api} audience={audience} /> : <AccessDenied /> })[view] || <AccessDenied />;
  if (audience === 'organisation' && view === 'fcacc') content = <FCACCPage api={api} session={session} />;
  if (audience === 'organisation' && view === 'malaria') content = <MalariaPage api={api} session={session} />;
  const viewAllowed = audience !== 'organisation' || canOpenView(session, view);
  const clinicalActive = viewAllowed && audience === 'organisation' && !session.user.must_change_password && session.organisation?.modules.includes('ohc') && clinicalViews.includes(view);
  if (clinicalActive && !clinicalVisited) setClinicalVisited(true);
  if (clinicalActive) content = null;
  const dispensaryActive = viewAllowed && audience === 'organisation' && !session.user.must_change_password && isDispensaryRoute(effectiveSearch, session);
  if (dispensaryActive) content = null;
  const ohcEnabled = session.organisation?.modules.includes('ohc');
  if (audience === 'organisation') {
    const module = Object.hasOwn(moduleNames, view) ? view : null;
    if (module && !dispensaryActive) content = session.organisation.modules.includes(module)
      ? module === 'pharmacy' && session.organisation.pharmacy_mode ? <Suspense fallback={<Loading />}><PharmacyPage key={session.organisation.pharmacy_mode} api={api} session={session} /></Suspense> : <ModuleWorkspacePage api={api} module={module} />
      : <AccessDenied description={`${moduleNames[module]} is not enabled for your organisation. Contact your administrator.`} />;
    else if (Object.hasOwn(pharmacyViews, view)) content = standalonePharmacy
      ? <Suspense fallback={<Loading />}><PharmacyPage api={api} session={session} section={view} /></Suspense>
      : <AccessDenied description="This page is available to supplying pharmacies." />;
    else if (!ohcEnabled && !commonViews.has(view)) content = <AccessDenied description="OHC is not enabled for your organisation. Contact your administrator." />;
  }
  if (!viewAllowed) content = <AccessDenied description="This page is not available for your account. Ask your Administrator to review Staff & access." />;
  return <AccessProvider session={session} api={api}><div onClick={internalLink} onSubmit={internalGetForm}><Shell audience={audience} session={session} view={dispensaryActive ? 'dispensary' : view} onLogout={onLogout} notificationCount={notificationCount} backHref={route.workspaceHref}><WordingProvider key={session.organisation?.id || audience} api={api} session={session}>{audience === 'organisation' && !session.user.must_change_password && standalonePharmacy && view === 'pharmacy-overview' && session.permissions.includes('procurement:manage') && <PharmacyInboxNotice api={api} mode={session.organisation.pharmacy_mode} standalone canApprove={session.permissions.includes('procurement:approve')} />}<div key={session.user.must_change_password ? "password-setup" : `${route.search}:${route.serial}`}>{content}</div>{audience === 'organisation' && ohcEnabled && !session.user.must_change_password && clinicalVisited && <div hidden={!clinicalActive}><ClinicalWorkspace key={JSON.stringify(session.permissions)} api={api} session={session} view={view} search={effectiveSearch} active={clinicalActive} /></div>}{audience === 'organisation' && ohcEnabled && !session.user.must_change_password && route.dispensaryVisited && <div hidden={!dispensaryActive}><DispensaryWorkspace api={api} session={session} active={dispensaryActive} search={effectiveSearch} /></div>}</WordingProvider></Shell></div></AccessProvider>;
}

export function PlatformApp({ audience }) {
  return <ThemeProvider><Application audience={audience} /></ThemeProvider>;
}
