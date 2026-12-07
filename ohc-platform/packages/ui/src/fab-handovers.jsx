import { useState } from 'react';
import { useResource } from './hooks.js';
import { Button, Loading, Notice, Pagination, dateTime } from './components.jsx';

function Contact({ title, value }) {
  return <div><span>{title}</span><strong>{value.name || value.custodian?.name || 'Unassigned'}</strong>{value.phone && <span>{value.phone}</span>}</div>;
}

export function FABHandovers({ api, zoneId }) {
  const [page, setPage] = useState(1);
  const resource = useResource(api, `/fab/zones/${zoneId}/handovers?page=${page}`);
  return <div className="fab-handovers">
    <p className="section-note">Each handover records both contacts, the Administrator and the time. Stock balances stay with the box.</p>
    {resource.loading ? <Loading /> : resource.error ? <><Notice>{resource.error}</Notice><Button onClick={resource.reload}>Retry handover history</Button></> : <>
      {!resource.data?.items.length && <p>No recorded handovers yet. New assignments and reassignments will appear here.</p>}
      {resource.data?.items.map(row=><article key={row.id} className="fab-handover" aria-label={`Handover ${row.box_code}`}>
        <div className="fab-handover-meta"><strong>{row.box_code}</strong><time dateTime={row.at}>{dateTime(row.at)}</time></div>
        <div className="fab-handover-contacts"><Contact title="From" value={row.from}/><Contact title="To" value={row.to}/></div>
        <p>Recorded by {row.by.name}</p>{row.note && <p>{row.note}</p>}
        {(row.location || row.asset_reference) && <small>{[row.location,row.asset_reference].filter(Boolean).join(' · ')}</small>}
      </article>)}
      <Pagination page={page} total={resource.data?.total || 0} onPage={setPage}/>
    </>}
  </div>;
}
