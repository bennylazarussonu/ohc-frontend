import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Loading, Notice } from './components.jsx';
import { renderWording, wordingDefaults } from './wording-library.js';

const defaults = { values: wordingDefaults, overrides: [], version: 0, frequent_wordings: { groups: {} } };
const WordingContext = createContext(defaults);

export function WordingProvider({ api, session, children }) {
  const organisation = session?.organisation?.id;
  const [state, setState] = useState(null), [error, setError] = useState('');
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const next = await api.request('/wording-templates');
      if (request !== sequence.current) return;
      if (next.organisation_id !== organisation) throw new Error('Organisation wording did not match this workspace. Reload the page.');
      setState(next); setError('');
    } catch (e) { if (request === sequence.current) setError(e.message); }
  }, [api, organisation]);
  useEffect(() => {
    if (!organisation || session.user.must_change_password) return;
    void Promise.resolve().then(load);
    const refresh = () => { if (document.visibilityState !== 'hidden') load(); };
    window.addEventListener('focus', refresh);
    // The sequence counter cancels in-flight requests; it is not a DOM ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { ++sequence.current; window.removeEventListener('focus', refresh); };
  }, [load, organisation, session.user.must_change_password]);
  const adopt = useCallback(next => {
    if (next.organisation_id !== organisation) throw new Error('Organisation wording did not match this workspace.');
    ++sequence.current; setState(next); setError('');
  }, [organisation]);
  const value = useMemo(() => ({ ...(state || defaults), refresh: load, adopt }), [state, load, adopt]);
  if (!organisation || session.user.must_change_password) return children;
  if (!state) return <div className="wording-startup">{error ? <><Notice>{error}</Notice><Button variant="secondary" onClick={load}>Retry organisation wording</Button></> : <Loading />}</div>;
  return <WordingContext.Provider value={value}>{error && <div role="status" className="wording-refresh-error">Unable to refresh organisation wording. Saved wording is still available. <Button variant="ghost" onClick={load}>Retry</Button></div>}{children}</WordingContext.Provider>;
}

export function useWording() {
  const context = useContext(WordingContext);
  return { ...context, text: (key, values) => renderWording(context.values[key] ?? wordingDefaults[key] ?? '', values) };
}

// A form owns its starting wording. Background Settings refreshes do not rewrite a draft.
export function useDraftWording() {
  const current = useWording();
  const [values] = useState(() => current.values);
  return (key, variables) => renderWording(values[key] ?? wordingDefaults[key] ?? '', variables);
}

export function useDraftFrequentWordings() {
  const current = useWording();
  const [library] = useState(() => current.frequent_wordings || { groups: {} });
  return library;
}
