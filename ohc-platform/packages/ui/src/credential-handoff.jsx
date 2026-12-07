import { useState } from 'react';
import { Copy, Eye, EyeOff, X } from 'lucide-react';
import { Button, Field, Notice, SurfacePanel } from './primitives.jsx';

export function CredentialHandoff({ username, password, onDismiss, loginUrl = `${location.origin}${location.pathname}` }) {
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  return <div role="region" aria-label="Temporary login details"><SurfacePanel title="Temporary login details" action={<Button variant="icon" aria-label="Dismiss login details" onClick={onDismiss}><X size={18} /></Button>}>
    <p className="section-note">Share these details privately with this person. They must change the temporary password at first sign-in. Dismissing this panel removes it from view; passwords cannot be retrieved later.</p>
    <div className="credential-fields"><Field label="Login username" value={username} readOnly autoComplete="off" /><Field label="Temporary password" value={password} type={visible ? 'text' : 'password'} readOnly autoComplete="off" /></div>
    <p className="credential-address">Login address: <a href={loginUrl} target="_blank" rel="noreferrer">{loginUrl}</a></p>
    <div className="form-actions"><Button variant="secondary" aria-label={visible ? 'Hide temporary password' : 'Show temporary password'} aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}{visible ? 'Hide password' : 'Show password'}</Button>
      <Button variant="secondary" onClick={async () => {
        setError(''); setCopied(false);
        try {
          if (!navigator.clipboard?.writeText) throw new Error('Unavailable');
          await navigator.clipboard.writeText(`Login: ${loginUrl}\nUsername: ${username}\nTemporary password: ${password}\nChange this password at first sign-in.`);
          setCopied(true);
        } catch { setError('Clipboard access is unavailable. Reveal the temporary password and select the fields to copy them manually.'); }
      }}><Copy size={17} />Copy credentials</Button></div><Notice>{error}</Notice><Notice success>{copied ? 'Credentials copied.' : ''}</Notice>
  </SurfacePanel></div>;
}
