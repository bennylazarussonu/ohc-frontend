export function canAccess(session, permission, legacy = true) {
  return session?.access?.configured ? session.access.permissions.includes(permission) : legacy;
}

export function canOpenView(session, view) {
  if (view === 'template-wording') return ['ADMIN', 'DOCTOR'].includes(session?.user?.role);
  if (!session?.access?.configured) return true;
  const checks = { home: ['dashboard:read'], workers: ['workers:read'], opd: ['opd:read', 'opd:create', 'opd:consult'],
    'pre-emp': ['preemployment:read'], 'id-renew': ['renewals:read'], fcacc: ['fcacc:read'], malaria: ['malaria:read'],
    dispensary: ['dispensary:read', 'fab:read'], fab: ['fab:read'], medicines: ['catalogue:read'], alerts: ['stock:read'],
    pharmacy: ['procurement:read'], 'pharmacy-overview': ['procurement:read'], 'pharmacy-indents': ['procurement:read'],
    'pharmacy-quotations': ['procurement:read'], 'pharmacy-orders': ['procurement:read'], 'pharmacy-invoices': ['procurement:read'] };
  return !checks[view] || checks[view].some(key => canAccess(session, key));
}
