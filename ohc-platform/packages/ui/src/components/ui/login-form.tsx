import { useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, HardHat, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react';
import { ItroshMark } from '../../itrosh-brand.jsx';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { Brand } from '../../layouts.jsx';
import { Notice } from '../../primitives.jsx';
import workerImage from '../../assets/login-worker.jpg';

export type LoginFormProps = {
  audience: 'organisation' | 'platform';
  onLogin: (username: string, password: string) => Promise<unknown> | void;
  initialMessage?: string;
};

export default function LoginForm({ audience, onLogin, initialMessage = '' }: LoginFormProps) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const submitting = useRef(false);
  const platform = audience === 'platform';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const data = new FormData(event.currentTarget);
    submitting.current = true; setError(''); setBusy(true);
    try { await onLogin(String(data.get('username') || ''), String(data.get('password') || '')); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to sign in. Please try again.'); }
    finally { submitting.current = false; setBusy(false); }
  }

  return <main className="login-page">
    <aside className="login-visual" aria-label="Occupational healthcare">
      <picture><source media="(min-width: 960px)" srcSet={workerImage} /><img src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" alt="A construction worker wearing a yellow safety helmet at work" width={1400} height={933} fetchPriority="high" /></picture>
      <div className="login-visual-shade" />
      <div className="login-visual-label"><HardHat size={20} strokeWidth={1.7} aria-hidden="true" /><span>OCCUPATIONAL HEALTHCARE</span></div>
      <div className="login-visual-copy"><span className="login-visual-rule" /><h2>Healthy people.<br />Safer workplaces.</h2><p>Every working day starts with people.<br />Their health is at the heart of what we do.</p><div className="login-visual-foot"><span><ItroshMark /> ITROSH</span></div></div>
    </aside>
    <section className="login-pane" aria-labelledby="login-title">
      <header className="login-header"><Brand platform={platform} /><span className="login-audience">{platform ? 'Platform admin' : 'Organisation workspace'}</span></header>
      <div className="login-form">
        <div className="login-form-heading"><span className="login-eyebrow">{platform ? 'PLATFORM ADMINISTRATION' : 'YOUR OHC WORKSPACE'}</span><h1 id="login-title">{platform ? 'Platform sign in' : 'Sign in'}</h1><p>{platform ? 'Manage organisations and access across OHC.' : 'Welcome back. Your team’s healthcare, in one place.'}</p></div>
        <Notice success>{initialMessage}</Notice>
        <form onSubmit={submit} aria-label={platform ? 'Platform sign in' : 'Organisation sign in'}>
          <fieldset className="login-controls" disabled={busy}><legend className="sr-only">Sign-in details</legend>
            <TextField label="Username" name="username" placeholder="Enter your username" leadingIcon={UserRound} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={64} required />
            <TextField label="Password" name="password" placeholder="Enter your password" type={visible ? 'text' : 'password'} leadingIcon={LockKeyhole} autoComplete="current-password" maxLength={256} required endAdornment={<Button variant="icon" aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} onClick={() => setVisible(value => !value)}>{visible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}</Button>} />
            <Notice>{error}</Notice>
            <Button type="submit" fullWidth busy={busy} disabled={busy} trailingIcon={busy ? undefined : ArrowRight}>{busy ? 'Signing in…' : 'Sign in'}</Button>
          </fieldset>
        </form>
        <p className="login-help">Need access or a password reset?<br />Contact your {platform ? 'platform owner' : 'organisation administrator'}.</p>
        <div className="login-assurance"><ShieldCheck size={17} strokeWidth={1.7} aria-hidden="true" /><span>Access is limited to your assigned workspace.</span></div>
      </div>
      <footer className="login-footer"><span>ITROSH</span><span>Workforce health · Safety · Wellbeing</span></footer>
    </section>
  </main>;
}
