import { ArrowUpRight } from 'lucide-react';
import { Button, Loading, Notice, PageTitle, StatusBadge, SurfacePanel } from './components.jsx';
import { useResource } from './hooks.js';

export function ModuleWorkspacePage({ api, module }) {
  const resource = useResource(api, `/workspaces/${module}`);
  if (resource.loading) return <Loading />;
  if (resource.error) return <><PageTitle title="Workspace unavailable" description="Your access to this service may have changed." /><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Try again</Button></>;
  const data = resource.data;
  const planned = data.features.every(feature => feature.status === 'planned');
  return <div className="module-workspace">
    <PageTitle title={data.name} description={data.description} />
    <section className="module-workspace-context" aria-label="Workspace access"><div><strong>{data.organisation_name}</strong><p>Your organisation’s accounts and access settings apply here.</p></div><StatusBadge tone="info">Service included</StatusBadge></section>
    {planned && <p className="module-workspace-note">These services are not available yet. You can continue using the available services in the navigation.</p>}
    <div className="module-workspace-features">{data.features.map(feature => <SurfacePanel key={feature.id} title={feature.title} action={<StatusBadge tone={feature.status === 'available' ? 'active' : 'neutral'}>{feature.status === 'available' ? 'Available' : 'Not available yet'}</StatusBadge>}>
      <p>{feature.description}</p>
      {feature.status === 'available' && feature.view && <a className="text-link" href={`?view=${encodeURIComponent(feature.view)}`}>Open {feature.title}<ArrowUpRight size={16} /></a>}
    </SurfacePanel>)}</div>
  </div>;
}
