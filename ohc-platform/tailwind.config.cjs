module.exports = {
  content: { relative: true, files: ['./apps/**/*.{js,jsx,ts,tsx,html}', './packages/ui/src/**/*.{js,jsx,ts,tsx}'] },
  corePlugins: { preflight: false },
  theme: { extend: { colors: {
    background: 'var(--color-cotton)', foreground: 'var(--color-ink)', border: 'var(--color-rule-2)', input: 'var(--color-field-border)', ring: 'var(--color-focus)',
    primary: { DEFAULT: 'var(--color-accent)', foreground: 'var(--color-accent-ink)' },
    secondary: { DEFAULT: 'var(--color-paper-2)', foreground: 'var(--color-ink-2)' },
    muted: { DEFAULT: 'var(--color-paper-2)', foreground: 'var(--color-muted)' },
    accent: { DEFAULT: 'var(--color-soft)', foreground: 'var(--color-soft-ink)' },
    destructive: { DEFAULT: 'var(--color-error)', foreground: 'var(--color-cotton)' },
    card: { DEFAULT: 'var(--color-cotton)', foreground: 'var(--color-ink)' },
    popover: { DEFAULT: 'var(--color-cotton)', foreground: 'var(--color-ink)' },
  } } },
  plugins: [],
};
