import { Button, Notice, SurfacePanel } from './components.jsx';
import { useResource } from './hooks.js';

export function FABReplenishmentApprovals({ api, revision, blocked, onReview }) {
  const queue = useResource(api, `/fab/replenishment-exceptions?revision=${revision}`);
  if (queue.loading || (!queue.error && !queue.data?.can_review)) return null;
  const refresh = <Button variant="secondary" onClick={queue.reload}>Refresh supply requests</Button>;
  if (!queue.error && !queue.data.total) return <div className="section-heading"><p>No supply problems awaiting review.</p>{refresh}</div>;
  return <SurfacePanel title="Supply problems awaiting review" className="fab-replenishment" action={refresh}>
    <Notice>{queue.error}</Notice>
    {queue.data?.items.map(row => <div className="fab-replenishment-review-row" key={row.id}>
      <div><strong>{row.zone.name} · {row.kind}</strong><p>{row.reason}</p><p className="section-note">{row.zone.location} · Reported by {row.requester.name}{row.own_request && ' · Another Administrator must review'}</p></div>
      <Button variant="secondary" disabled={blocked} onClick={() => onReview(row.zone_id)}>Open box for review</Button>
    </div>)}
    {queue.data?.total > 100 && <p className="section-note">Showing the oldest 100 pending problems. Reviewed requests leave this list.</p>}
  </SurfacePanel>;
}
