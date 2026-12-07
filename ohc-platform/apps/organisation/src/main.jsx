import { startWorkspace } from '../../../packages/ui/src/workspace-startup.js';
import '../../../packages/ui/src/workspace-startup.css';

startWorkspace({ load: () => import('./application.jsx') });
