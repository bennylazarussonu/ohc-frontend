import { createRoot } from 'react-dom/client';
import { PlatformApp } from '@ohc/ui';
import '@ohc/ui/styles.css';
import '../../../packages/ui/src/itrosh.css';
createRoot(document.getElementById('root')).render(<PlatformApp audience="platform" />);
