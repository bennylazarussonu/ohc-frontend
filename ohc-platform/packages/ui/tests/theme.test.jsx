import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { ThemeProvider, ThemeSelector, ThemeToggle } from '../src/theme.jsx';

afterEach(() => {
  localStorage.removeItem('ohc.appearance');
  delete document.documentElement.dataset.theme;
});

it('applies and persists the appearance selected by the user', async () => {
  render(<ThemeProvider><ThemeSelector /></ThemeProvider>);
  expect(screen.getByRole('button', { name: 'Light', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(screen.getByRole('button', { name: 'Dark', exact: true }));
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  expect(localStorage.getItem('ohc.appearance')).toBe('dark');
});

it('restores the saved appearance and provides a working header toggle', async () => {
  localStorage.setItem('ohc.appearance', 'dark');
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  await userEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }));
  expect(document.documentElement).toHaveAttribute('data-theme', 'light');
  expect(localStorage.getItem('ohc.appearance')).toBe('light');
});
