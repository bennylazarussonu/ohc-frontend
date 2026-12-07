export const pharmacyViews = {
  'pharmacy-overview': 'Overview',
  'pharmacy-indents': 'Indents',
  'pharmacy-quotations': 'Quotations',
  'pharmacy-orders': 'Orders',
  'pharmacy-invoices': 'Invoice documents',
  // Kept for existing bookmarks. New navigation uses the four clear workflow queues above.
  'pharmacy-requests': 'Indents',
  'pharmacy-settings': 'Settings',
};

export function isStandalonePharmacy(session) {
  return session.organisation?.pharmacy_mode === 'commercial' && session.organisation.modules.includes('pharmacy') && !session.organisation.modules.includes('ohc');
}

export function pharmacyRequestsView() {
  const view = new URLSearchParams(location.search).get('view');
  return view?.startsWith('pharmacy-') ? (view === 'pharmacy-requests' ? 'pharmacy-indents' : view) : 'pharmacy';
}
