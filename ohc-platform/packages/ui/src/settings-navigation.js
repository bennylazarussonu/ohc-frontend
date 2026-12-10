// Settings share one shell across modules; operational routes keep their own pages.
export function isSettingsView(audience, view) {
  return ['profile', 'security', 'appearance', 'settings', 'pharmacy-settings', 'audit', 'template-wording', ...(audience === 'organisation' ? ['organisation', 'users', 'doctors'] : [])].includes(view);
}

export const settingsTitles = {
  profile: 'My profile', settings: 'My profile', 'pharmacy-settings': 'My profile',
  security: 'Password & security', appearance: 'Appearance',
  'template-wording': 'Template wording', organisation: 'Organisation details', users: 'Staff & access', doctors: 'Doctors', audit: 'Audit history',
};

export function workspaceHome(audience, session) {
  if (audience === 'platform') return '?view=organisations';
  const org = session.organisation;
  if (session.access?.configured) {
    const rights = session.access.permissions;
    if (session.access.profile_id === 'fab_custodian' && rights.includes('fab:read')) return '?view=fab';
    if (org?.modules.includes('ohc') && rights.includes('dashboard:read')) return '?view=home';
    if (org?.modules.includes('ohc') && rights.includes('dispensary:read')) return '?view=dispensary';
    if (rights.includes('workers:read')) return '?view=workers';
    if (org?.pharmacy_mode === 'commercial' && rights.includes('procurement:read')) return '?view=pharmacy-overview';
    if (!org?.modules.includes('ohc') || !rights.includes('preemployment:read')) return '?view=profile';
    return '?view=pre-emp';
  }
  return org?.pharmacy_mode === 'commercial' && org.modules.includes('pharmacy') && !org.modules.includes('ohc')
    ? '?view=pharmacy-overview' : org?.modules.includes('ohc') ? '?view=home' : '?view=notifications';
}

// Resolve a missing view before either selecting or activating a workspace.
export function resolveWorkspaceSearch(audience, session, search) {
  const params = new URLSearchParams(search);
  if (!params.get('view')) params.set('view', new URLSearchParams(workspaceHome(audience, session)).get('view'));
  return `?${params}`;
}

export function settingsSections({ audience, permissions = [], modules = [], access, role }) {
  return [
    { label: 'Your account', items: [['profile', 'My profile', 'profile'], ['security', 'Password & security', 'security'], ['appearance', 'Appearance', 'appearance']] },
    { label: audience === 'platform' ? 'Platform' : 'Organisation', items: [
      ...(audience === 'organisation' && ['ADMIN', 'DOCTOR'].includes(role) ? [['template-wording', 'Template wording', 'wording']] : []),
      ...(audience === 'organisation' ? [['organisation', 'Organisation details', 'organisation']] : []),
      ...(audience === 'organisation' && permissions.includes('users:manage') ? [['users', 'Staff & access', 'users']] : []),
      ...(audience === 'organisation' && modules.includes('ohc') && permissions.includes(access?.configured ? 'doctors:manage' : 'users:manage') ? [['doctors', 'Doctors', 'doctors']] : []),
      ...(audience === 'platform' || permissions.includes('audit:read') ? [['audit', 'Audit history', 'audit']] : []),
    ] },
  ].filter(section => section.items.length);
}
