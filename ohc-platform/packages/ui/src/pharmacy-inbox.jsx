import { useEffect } from 'react';
import { useResource } from './hooks.js';

export function PharmacyInboxNotice({ api, mode, standalone = false, canApprove = false }) {
  const resource = useResource(api, '/pharmacy/indents?page=1&search=');
  const reload = resource.reload;
  useEffect(() => {
    const refresh = () => { if (document.visibilityState !== 'hidden') reload(); };
    const timer = setInterval(refresh, 30000); window.addEventListener('focus', refresh);
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [reload]);
  const count = resource.data?.attention_total || 0;
  const pending = resource.data?.ioc_pending_total || 0;
  if (canApprove && pending) return <p className="pharmacy-inbox" role="status">{pending} IOC{pending === 1 ? '' : 's'} need your approval. <a className="text-link" href="?view=pharmacy&desk=quotations">Review IOC approvals</a></p>;
  if (!count) return null;
  return <p className="pharmacy-inbox" role="status">{count} {mode === 'internal' ? 'indents have quotations ready to review.' : 'new or revised indents need your quotation.'} <a className="text-link" href={standalone ? '?view=pharmacy-indents&attention=1' : '?view=pharmacy&attention=1'}>{mode === 'internal' ? 'Review quotations' : 'View indents'}</a></p>;
}
