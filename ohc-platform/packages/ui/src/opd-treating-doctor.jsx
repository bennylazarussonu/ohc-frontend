import { useEffect, useRef, useState } from 'react';
import { Button, Field, Loading, Notice } from './components.jsx';

export function AdministratorTreatingDoctor({ api, selectedId, onSelected, onReady, disabled }) {
  const initialId = useRef(selectedId);
  const [state, setState] = useState({ loading: true, items: [], error: '' });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    onReady(false);
    async function load() {
      try {
        const items = [];
        let page = 1, total;
        do {
          const result = await api.request(`/doctors?page=${page}&page_size=100&available_only=true`);
          if (!active) return;
          const rows = Array.isArray(result.items) ? result.items.filter(row => row.available !== false) : [];
          items.push(...rows); total = result.total ?? items.length;
          if (!rows.length) break;
          page += 1;
        } while (items.length < total);
        const chosen = items.some(row => row.id === initialId.current) ? initialId.current : !initialId.current && items.length === 1 ? items[0].id : '';
        setState({ loading: false, items, error: '' });
        onSelected(chosen); onReady(!!chosen);
      } catch (error) { if (active) setState({ loading: false, items: [], error: error.message }); }
    }
    void load();
    return () => { active = false; };
  }, [api, onReady, onSelected, retry]);
  if (state.loading) return <Loading />;
  if (state.error) return <><Notice>Unable to load treating doctors: {state.error}</Notice><Button variant="secondary" disabled={disabled} onClick={() => setRetry(value => value + 1)}>Retry treating doctors</Button></>;
  return <div className="opd-admin-doctor"><Field label="Treating doctor" name="treating_doctor_id" value={selectedId} aria-required="true" disabled={disabled || !state.items.length} onChange={event => { onSelected(event.target.value); onReady(state.items.some(row => row.id === event.target.value)); }} hint="Select the doctor responsible for this consultation."><option value="">Select treating doctor</option>{state.items.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.name}{doctor.regn_no ? ` · ${doctor.regn_no}` : ''}</option>)}</Field>{!state.items.length && <Notice>No available treating doctors. Add or activate a Doctor in Settings → Doctors before completing this consultation.</Notice>}</div>;
}
