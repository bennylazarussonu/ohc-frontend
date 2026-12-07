import { useSyncExternalStore } from 'react';

export function clinicalWorkerId(search) {
  const value = new URLSearchParams(search).get('worker');
  return /^[a-f0-9]{24}$/i.test(value || '') ? value.toLowerCase() : null;
}

export function clinicalWorkerHref(view, workerId, tab) {
  const params = new URLSearchParams({ view: ['workers', 'opd', 'id-renew'].includes(view) ? view : 'workers' });
  if (/^[a-f0-9]{24}$/i.test(workerId || '')) params.set('worker', workerId.toLowerCase());
  if (view === 'workers' && ['overview', 'history', 'renewals'].includes(tab)) params.set('tab', tab);
  return `?${params}`;
}

const subscribe = callback => { window.addEventListener('popstate', callback); return () => window.removeEventListener('popstate', callback); };
export function useClinicalSearch() {
  return useSyncExternalStore(subscribe, () => window.location.search, () => '');
}
