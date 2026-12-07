import { useEffect, useId, useState } from 'react';

export function ContractorTypeahead({ api, value, onChange }) {
  const listId = useId();
  const [options, setOptions] = useState([]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      api.request(`/workers/contractors?search=${encodeURIComponent(value)}`)
        .then(data => { if (active) setOptions(data.items || []); })
        .catch(() => { if (active) setOptions([]); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [api, value]);
  return <label><span>Agency</span><input type="search" aria-label="Agency" placeholder="All agencies" list={listId} value={value} maxLength={160} autoComplete="off" onChange={event => onChange(event.target.value)} /><datalist id={listId}>{options.map(name => <option key={name} value={name} />)}</datalist></label>;
}
