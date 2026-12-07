import { useCallback, useEffect, useState } from 'react';
import { navigate } from './navigation.js';

export function useResource(api, path) {
  const [version, setVersion] = useState(0);
  const key = `${path}:${version}`;
  const [state, setState] = useState({ data: null, error: '', key: null });
  const reload = useCallback(() => setVersion(value => value + 1), []);
  useEffect(() => {
    let active = true;
    api.request(path).then(data => { if (active) setState({ data, error: '', key }); })
      .catch(error => { if (active) setState({ data: null, error: error.message, key }); });
    return () => { active = false; };
  }, [api, path, key]);
  return { ...state, loading: state.key !== key, reload };
}

export function pageFromUrl() {
  const value = Number(new URLSearchParams(location.search).get('page'));
  return Number.isInteger(value) && value > 0 ? value : 1;
}

export function useRetainedResource(api, path) {
  const [version, setVersion] = useState(0);
  const key = `${path}:${version}`;
  const [state, setState] = useState({ data: null, error: '', key: null });
  const reload = useCallback(() => setVersion(value => value + 1), []);
  useEffect(() => {
    let active = true;
    api.request(path).then(data => { if (active) setState({ data, error: '', key }); })
      .catch(error => { if (active) setState(previous => ({ ...previous, error: error.message, key })); });
    return () => { active = false; };
  }, [api, path, key]);
  return { ...state, loading: state.key !== key, reload };
}

export function goToPage(page) {
  const url = new URL(location.href);
  url.searchParams.set('page', page);
  navigate(url);
}
