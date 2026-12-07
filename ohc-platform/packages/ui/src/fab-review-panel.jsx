import { useId, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { RecordDialog } from './record-dialog.jsx';
import { Button } from './components.jsx';
import { useResource } from './hooks.js';
import { FABExcessRequests } from './fab-excess.jsx';
import { FABReplenishmentApprovals } from './fab-replenishment-approvals.jsx';

export function FABReviewPanel({ api, revision, blocked, onChanged, onReview }) {
  const [open, setOpen] = useState(false), [visited, setVisited] = useState(false);
  const id = useId();
  const excess = useResource(api, `/fab/excess-stock?status=Pending&page=1&revision=${revision}`);
  const supplies = useResource(api, `/fab/replenishment-exceptions?revision=${revision}`);
  const total = (excess.data?.total || 0) + (supplies.data?.total || 0);
  const error = excess.error || supplies.error;
  return <section className="fab-review-panel" aria-label="Box approvals">
    <div className="fab-review-toolbar">
      <Button variant="secondary" aria-expanded={open} aria-controls={id} onClick={() => {setVisited(true);setOpen(value=>!value);}}>Approvals <span className={total ? 'fab-pending-count' : 'fab-quiet-count'}>{excess.loading || supplies.loading ? 'Checking…' : error ? 'Unavailable' : `${total} pending`}</span></Button>
      {error && <span role="alert">Couldn’t load the approval count</span>}
    </div>
    {visited && open && <RecordDialog title="Pending approvals" className="fab-approvals-dialog" headerActions={<Button variant="ghost" aria-label="Refresh approvals" title="Refresh approvals" onClick={() => {excess.reload();supplies.reload();}}><RefreshCw size={16}/></Button>} wide onClose={()=>setOpen(false)}><div id={id} className="fab-review-content">
      <FABReplenishmentApprovals api={api} revision={revision} blocked={blocked} onReview={target=>{onReview(target);setOpen(false);}} />
      <FABExcessRequests api={api} revision={revision} blocked={blocked} onChanged={onChanged} />
    </div></RecordDialog>}
  </section>;
}
