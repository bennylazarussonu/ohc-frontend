import { createContext, useContext, useEffect, useState } from 'react';
import { Check, Moon, Sun } from 'lucide-react';
import { Button } from './primitives.jsx';

const ThemeContext = createContext(null);
const storageKey = 'ohc.appearance';

function readTheme() {
  try { return { theme: localStorage.getItem(storageKey) === 'dark' ? 'dark' : 'light', canStore: true }; }
  catch { return { theme: 'light', canStore: false }; }
}

export function ThemeProvider({ children }) {
  const [appearance, setAppearance] = useState(readTheme);
  const { theme, canStore } = appearance;
  const setTheme = value => {
    let saved = true;
    try { localStorage.setItem(storageKey, value); } catch { saved = false; }
    setAppearance({ theme: value, canStore: saved });
  };
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return <ThemeContext.Provider value={{ theme, setTheme, canStore }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('Appearance controls require ThemeProvider');
  return context;
}

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const next = theme === 'light' ? 'dark' : 'light';
  return <Button variant="icon" aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`} onClick={() => setTheme(next)}>{theme === 'light' ? <Moon size={21} /> : <Sun size={21} />}</Button>;
}

export function ThemeSelector() {
  const { theme, setTheme } = useTheme();
  return <fieldset className="appearance-options"><legend className="sr-only">Colour theme</legend>{[['light', 'Light', Sun, 'White surfaces, navy navigation and cobalt actions'], ['dark', 'Dark', Moon, 'Navy surfaces and comfortable contrast']].map(([value, label, Icon, description]) => <label className={`appearance-option ${theme === value ? 'is-selected' : ''}`} key={value}>
    <input type="radio" name="appearance" value={value} checked={theme === value} onChange={() => setTheme(value)} aria-label={label} />
    <div className={`appearance-preview appearance-preview-${value}`} aria-hidden="true"><div className="preview-sidebar"><i /><i /><i /></div><div className="preview-workspace"><div className="preview-header"><span /><b /></div><div className="preview-content"><span /><div /><div /><div /></div></div></div>
    <span className="appearance-option-label"><Icon size={18} aria-hidden="true" /><strong>{label}</strong><span className="appearance-selected-mark" aria-hidden="true">{theme === value && <Check size={15} />}</span></span><span className="appearance-option-description">{description}</span>
  </label>)}</fieldset>;
}
