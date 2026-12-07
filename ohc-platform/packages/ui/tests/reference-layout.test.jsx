import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ProfilePage } from '../src/pages.jsx';
import { ThemeProvider } from '../src/theme.jsx';

const session = {
  user: { name: 'Review Admin', username: 'review.admin', role: 'ADMIN', must_change_password: false },
  organisation: { name: 'OHC Review Workspace', modules: ['ohc'], slug: 'ohc-review' },
  permissions: ['organisation:read', 'users:manage', 'audit:read'],
};

describe('reference profile layout', () => {
  it('keeps account information visible and opens password fields only when requested', async () => {
    render(<ThemeProvider><ProfilePage session={session} api={{}} onChanged={() => {}} onLogout={async () => {}} /></ThemeProvider>);
    expect(screen.getByText('Review Admin')).toBeVisible();
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Change password', exact: true }));
    expect(screen.getByLabelText('Current password')).toBeVisible();
    expect(screen.getByLabelText('New password', { exact: true })).toBeRequired();
  });

  it('opens the required password form automatically for a temporary account', () => {
    render(<ThemeProvider><ProfilePage session={{ ...session, user: { ...session.user, must_change_password: true } }} api={{}} onChanged={() => {}} onLogout={async () => {}} /></ThemeProvider>);
    expect(screen.getByLabelText('Current password')).toBeVisible();
    expect(screen.getByText(/Set a new password before continuing/)).toBeVisible();
  });
});
