import { useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { PlatformApp } from '@ohc/ui';
import { WorkspaceRecovery } from '../../../packages/ui/src/workspace-recovery.jsx';
import '@ohc/ui/styles.css';
import '../../../packages/ui/src/itrosh.css';

function OrganisationApplication({ onReady }) {
  useLayoutEffect(onReady, [onReady]);
  return <WorkspaceRecovery><PlatformApp audience="organisation" /></WorkspaceRecovery>;
}

export function mountWorkspace(root, onReady) {
  createRoot(root).render(<OrganisationApplication onReady={onReady} />);
}
