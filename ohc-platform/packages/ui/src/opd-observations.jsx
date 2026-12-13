import { useEffect, useRef, useState } from 'react';
import { History } from 'lucide-react';
import { Field, dateTime } from './components.jsx';
import { Button, FormLayout } from './components/ui/ohc';
import { dateOnly } from './worker-fields.jsx';
import { randomNormalVitals } from './clinical-prefill.js';
import './opd-observations.css';

const vitalKeys = ['temperature', 'heart_rate', 'blood_pressure', 'spo2'];
const labels = { weight: 'Weight', height: 'Height', temperature: 'Temperature (°C)', heart_rate: 'Heart rate (beats/min)', blood_pressure: 'Blood pressure', spo2: 'SpO₂ (%)' };
const measured = (value, max) => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max;
function savedVitals(row) {
  const v = row.values || {}, result = {};
  if (measured(v.weight, 500)) result.weight = String(v.weight);
  if (measured(v.temperature, 60)) result.temperature = String(v.temperature);
  if (measured(v.pulse, 400) && Number.isInteger(v.pulse)) result.heart_rate = String(v.pulse);
  if (measured(v.systolic, 400) && measured(v.diastolic, 300) && v.systolic > v.diastolic) result.blood_pressure = `${v.systolic}/${v.diastolic}`;
  if (measured(v.spo2, 100)) result.spo2 = String(v.spo2);
  return result;
}

export function OPDObservations({ api, workerId, record, clinical = {}, disabled = false, canVerify = false, onChanged }) {
  const [values, setValues] = useState(() => Object.fromEntries(['weight', 'height', ...vitalKeys].map(key => [key, String(clinical[key] ?? '')])));
  const [fallbackSample] = useState(() => randomNormalVitals());
  const currentValues = useRef(values), touched = useRef(new Set()), disabledNow = useRef(disabled), changed = useRef(onChanged);
  const [generated, setGenerated] = useState(record?.data_context === 'classroom');
  const [clinicalReviewed, setClinicalReviewed] = useState(false);
  const [reference, setReference] = useState(clinical.height_reference || null);
  const [source, setSource] = useState(null), [applied, setApplied] = useState({}), [previous, setPrevious] = useState([]);
  const [sourceError, setSourceError] = useState(''), [historical, setHistorical] = useState(false), [revision, setRevision] = useState(0);
  const [entryMode, setEntryMode] = useState(clinical.vitals_entry_mode || 'manual');
  useEffect(() => { disabledNow.current = disabled; changed.current = onChanged; }, [disabled, onChanged]);
  useEffect(() => {
    if (!workerId || !api) return;
    let active = true;
    const params = new URLSearchParams();
    if (record?.encounter_date) params.set('as_of', record.encounter_date);
    if (record?.id) params.set('exclude_id', record.id);
    const measurements = `/workers/${workerId}/measurements?target=opd${record?.id ? `&exclude_id=${record.id}` : ''}`;
    Promise.allSettled([
      api.request(measurements),
      api.request(`/opd/workers/${workerId}/height${params.size ? `?${params}` : ''}`),
    ]).then(([readings, savedHeight]) => {
      if (!active) return;
      const response = readings.status === 'fulfilled' ? readings.value : null;
      const mismatch = response?.worker_id && response.worker_id !== workerId;
      const data = response?.worker_id === workerId && response.today ? response : null;
      const current = Array.isArray(data?.current) ? data.current.filter(row => row.examination_date === data.today && !(row.source === 'opd' && row.id === record?.id)) : [];
      const older = Array.isArray(data?.previous) ? data.previous : [];
      const oldVisit = !!record?.encounter_date && (!data?.today || record.encounter_date !== data.today);
      const rawHeight = savedHeight.status === 'fulfilled' ? savedHeight.value : null;
      const knownHeight = measured(rawHeight?.height, 300) && rawHeight?.height_reference?.id && rawHeight.height_reference.examination_date ? rawHeight : null;
      setSource(knownHeight); setHistorical(oldVisit); setPrevious(oldVisit ? [...current, ...older] : older);
      setSourceError(readings.status === 'rejected' || mismatch ? 'Saved readings could not be loaded for this worker. Enter measured readings below.' : savedHeight.status === 'rejected' ? 'Saved height could not be loaded. You can enter a measured height.' : '');
      if (oldVisit || mismatch || disabledNow.current) return;
      if (!record?.id && (data?.sample_prefill || !current.length)) {
        const sample = data?.sample_prefill || fallbackSample, additions = {};
        for (const key of ['weight', 'height', ...vitalKeys]) {
          if (sample[key] != null && !currentValues.current[key].trim() && !touched.current.has(key)) additions[key] = String(sample[key]);
        }
        setGenerated(!!data?.sample_prefill);
        setSource(null); setSourceError(''); setApplied({});
        if (Object.hasOwn(additions, 'height')) setReference(null);
        if (Object.keys(additions).length) {
          currentValues.current = { ...currentValues.current, ...additions };
          setValues(currentValues.current); changed.current?.();
        }
        return;
      }
      if (record?.data_context === 'classroom') return;
      const additions = {}, origins = {};
      for (const row of current) {
        for (const [key, value] of Object.entries(savedVitals(row))) {
          if (!Object.hasOwn(additions, key) && !currentValues.current[key].trim() && !touched.current.has(key)) { additions[key] = value; origins[key] = row; }
        }
      }
      if (knownHeight && !currentValues.current.height.trim() && !touched.current.has('height')) {
        additions.height = String(knownHeight.height); setReference(knownHeight.height_reference);
      }
      if (Object.keys(additions).length) {
        currentValues.current = { ...currentValues.current, ...additions };
        setValues(currentValues.current); setApplied(old => ({ ...old, ...origins })); changed.current?.();
      }
    });
    return () => { active = false; };
  }, [api, workerId, record?.id, record?.encounter_date, record?.data_context, revision, fallbackSample]);
  const change = (key, value) => {
    setClinicalReviewed(false);
    touched.current.add(key); currentValues.current = { ...currentValues.current, [key]: value }; setValues(currentValues.current);
    setApplied(old => { const next = { ...old }; delete next[key]; return next; });
    if (key === 'height') setReference(null);
    if (vitalKeys.includes(key)) setEntryMode('manual');
    onChanged?.();
  };
  const height = Number(values.height), weight = Number(values.weight);
  const bmi = height > 0 && height <= 300 && weight > 0 && weight <= 500 ? (weight / ((height / 100) ** 2)).toFixed(2) : '—';
  const sources = Object.entries(applied).reduce((rows, [field, row]) => {
    const key = `${row.source}:${row.id}`;
    if (!rows[key]) rows[key] = { row, fields: [] };
    rows[key].fields.push(labels[field]); return rows;
  }, {});
  return <FormLayout title="Current observations">
    <div className="opd-current-readings">
      <Field label="Weight (kg)" name="opd_weight" type="number" min="0.1" max="500" step="0.1" required value={values.weight} onChange={event => change('weight', event.target.value)} />
      <div><Field label="Height (cm)" name="height" type="number" min="0.1" max="300" step="0.1" value={values.height} onChange={event => change('height', event.target.value)} />{reference ? <small className="opd-height-note">Recorded {dateOnly(reference.examination_date)} · reused height</small> : source && <small className="opd-height-note">Previously recorded: {source.height} cm · {dateOnly(source.height_reference.examination_date)}{historical ? ' · reference only' : ''}</small>}</div>
      <div className="opd-bmi"><span>BMI (kg/m²)</span><output aria-label="Calculated BMI">{bmi}</output><small>Calculated from height and this visit’s weight</small></div>
      {vitalKeys.map(key => <Field key={key} label={labels[key]} name={key} type={key === 'blood_pressure' ? 'text' : 'number'} {...(key === 'blood_pressure' ? { maxLength: 80 } : { min: key === 'heart_rate' ? 1 : '0.1', max: key === 'temperature' ? 60 : key === 'heart_rate' ? 400 : 100, step: key === 'heart_rate' ? 1 : 0.1 })} value={values[key]} onChange={event => change(key, event.target.value)} />)}
    </div>
    {Object.values(sources).map(({ row, fields }) => <p className="opd-reading-source" key={`${row.source}:${row.id}`}><strong>{fields.join(', ')}</strong> from {row.label} {row.number || ''} · {row.recorded_by?.name || 'Recorder not recorded'} · {row.recorded_at ? dateTime(row.recorded_at) : dateOnly(row.examination_date)}. Review before saving.{row.updated_at && <span> Updated by {row.updated_by?.name || 'Recorder not recorded'} · {dateTime(row.updated_at)}.</span>}{Array.isArray(row.notes) && row.notes.length > 0 && <span> {row.notes.join(' ')}</span>}</p>)}
    {previous.length > 0 && <details className="opd-reading-reference"><summary><History size={14} aria-hidden="true" />{historical ? 'Saved readings' : 'Earlier readings'} ({previous.length}) · reference only</summary>{previous.map(row => <div key={`${row.source}:${row.id}`}><strong>{row.label} {row.number || ''} · {dateOnly(row.examination_date)}</strong><small>{row.recorded_by?.name || 'Recorder not recorded'}{row.recorded_at ? ` · ${dateTime(row.recorded_at)}` : ''}</small><dl>{Object.entries(savedVitals(row)).map(([key, value]) => <div key={key}><dt>{labels[key]}</dt><dd>{value}</dd></div>)}</dl></div>)}</details>}
    {sourceError && <div className="opd-reading-source"><span>{sourceError}</span> <Button variant="ghost" disabled={disabled} onClick={() => setRevision(old => old + 1)}>Retry saved readings</Button></div>}
    {generated && <div className="opd-reading-source"><p>This visit uses sample readings. Verify the patient's measured observations and consultation before using it for stock dispensing.</p>{canVerify && <label className="clinical-review-check"><input type="checkbox" checked={clinicalReviewed} disabled={disabled} onChange={event => { setClinicalReviewed(event.target.checked); onChanged?.(); }} />I have verified these observations against the patient and reviewed this consultation for clinical use.</label>}</div>}
    {generated && !clinicalReviewed && <input type="hidden" name="classroom_reviewed" value="true" />}
    <input type="hidden" name="clinical_reviewed" value={clinicalReviewed ? 'true' : 'false'} />
    <input type="hidden" name="classroom" value={generated && !clinicalReviewed ? 'true' : 'false'} />
    <input type="hidden" name="height_reference" value={reference ? JSON.stringify(reference) : ''} /><input type="hidden" name="vitals_entry_mode" value={entryMode} />
  </FormLayout>;
}
