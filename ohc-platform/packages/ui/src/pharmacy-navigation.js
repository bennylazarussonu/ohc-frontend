export const pharmacyViews = {
  'pharmacy-overview': 'Overview',
  'pharmacy-indents': 'Supply desk',
  'pharmacy-quotations': 'Supply desk',
  'pharmacy-orders': 'Supply desk',
  'pharmacy-invoices': 'Supply desk',
  // Kept for existing bookmarks. New navigation uses one supply desk with a view selector.
  'pharmacy-requests': 'Supply desk',
  'pharmacy-settings': 'Settings',
};

export function isStandalonePharmacy(session) {
  return session.organisation?.pharmacy_mode === 'commercial' && session.organisation.modules.includes('pharmacy') && !session.organisation.modules.includes('ohc');
}

export function pharmacyRequestsView() {
  const view = new URLSearchParams(location.search).get('view');
  return view?.startsWith('pharmacy-') ? (view === 'pharmacy-requests' ? 'pharmacy-indents' : view) : 'pharmacy';
}
