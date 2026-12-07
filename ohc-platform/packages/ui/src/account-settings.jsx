import { useRef, useState } from 'react';
import { Building2, KeyRound, ShieldCheck } from 'lucide-react';
import { Avatar, moduleNames } from './components.jsx';
import { roleLabel } from './layouts.jsx';
import { Button, InlineNotice, PasswordField, StatusBadge, Surface } from './components/ui/ohc';
import { ThemeSelector, useTheme } from './theme.jsx';
import { SettingsPage, SettingsSection } from './settings-page.jsx';

export function ProfilePage({ session }) {
  const { user, organisation } = session;
  const workspace = organisation?.name || 'OHC Healthcare Platform';
  return <SettingsPage title="My profile" description="Your account details and access.">
    <Surface className="account-settings-surface">
      <div className="profile-identity"><Avatar name={user.name} size="large" tone="green" /><div><span className="account-eyebrow">Your account</span><h2>{user.name}</h2></div><StatusBadge>{roleLabel(user.role)}</StatusBadge></div>
      <SettingsSection title="Account details" description="These details identify your activity and the workspace you belong to.">
        <dl className="account-detail-rows"><div><dt>Username</dt><dd>{user.username}</dd></div><div><dt>Organisation</dt><dd><span className="account-workspace-name"><Building2 size={17} aria-hidden="true" />{workspace}</span></dd></div>{organisation && <div><dt>Available services</dt><dd><div className="account-module-labels">{organisation.modules.length ? organisation.modules.map(module => <span key={module}>{moduleNames[module] || module}</span>) : <span>No services included</span>}</div></dd></div>}</dl>
      </SettingsSection>
      <div className="account-settings-footnote"><ShieldCheck size={17} aria-hidden="true" /><p>{organisation ? 'Your organisation administrator manages your name, username and access.' : 'Your account details are managed by platform administration.'}</p></div>
    </Surface>
  </SettingsPage>;
}

export function SecurityPage({ session, api, onChanged }) {
  const required = session.user.must_change_password;
  const [error, setError] = useState('');
  const [mismatch, setMismatch] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  return <SettingsPage title={required ? 'Set your password' : 'Password & security'} description={required ? 'Choose your own password before opening your workspace.' : 'Keep your sign-in details secure.'}>
    <Surface className="account-settings-surface">
      {required && <div className="password-setup-note"><StatusBadge tone="warning">Password change required</StatusBadge><p>Your administrator supplied a temporary password. Replace it with a password only you know.</p></div>}
      <SettingsSection title={required ? 'Choose a new password' : 'Change password'} description={`Signed in as ${session.user.username}. Use your ${required ? 'temporary' : 'current'} password to confirm this change.`} className="security-settings-section">
        <form className="account-password-form" aria-label="Change password" onInput={() => { setError(''); setMismatch(''); }} onSubmit={async event => {
          event.preventDefault();
          if (saving.current) return;
          const form = event.currentTarget;
          const data = new FormData(form);
          setError(''); setMismatch('');
          if (data.get('new_password') !== data.get('confirm_password')) { setMismatch('The new passwords do not match.'); form.elements.namedItem('confirm_password').focus(); return; }
          saving.current = true; setBusy(true);
          try {
            await api.post('/auth/change-password', { current_password: data.get('current_password'), new_password: data.get('new_password') });
            form.reset(); onChanged();
          } catch (failure) { setError(failure.message); } finally { saving.current = false; setBusy(false); }
        }}>
          <input type="hidden" name="username" value={session.user.username} />
          <PasswordField label="Current password" name="current_password" autoComplete="current-password" required maxLength={256} disabled={busy} autoFocus={required} />
          <PasswordField label="New password" name="new_password" autoComplete="new-password" required minLength={12} maxLength={256} hint="At least 12 characters." disabled={busy} />
          <PasswordField label="Confirm new password" name="confirm_password" autoComplete="new-password" required minLength={12} maxLength={256} error={mismatch || undefined} disabled={busy} />
          <InlineNotice>{error}</InlineNotice>
          <div className="password-save-note"><KeyRound size={17} aria-hidden="true" /><p>Changing your password signs you out of all sessions. Sign in again with your new password.</p></div>
          <div className="account-form-actions"><Button type="submit" busy={busy}>{busy ? 'Updating…' : 'Update password'}</Button></div>
        </form>
      </SettingsSection>
    </Surface>
  </SettingsPage>;
}

export function AppearancePage() {
  const { canStore } = useTheme();
  return <SettingsPage title="Appearance" description="Choose the display that feels comfortable for you.">
    <Surface className="account-settings-surface"><SettingsSection title="Colour theme" description="Changes apply immediately throughout the app."><ThemeSelector /><p className="appearance-save-note">{canStore ? 'Your choice is saved automatically in this browser.' : 'This browser cannot save your choice. It will apply until you close or reload the app.'}</p></SettingsSection></Surface>
  </SettingsPage>;
}
