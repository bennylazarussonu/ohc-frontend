import { Field } from './components.jsx';

export const emptyBoxDetails = () => ({ zone_name: '', location: '', holder_name: '', holder_phone: '', asset_reference: '' });
export const boxCode = zone => zone.box_code || `FAB-${String(zone.number).padStart(5, '0')}`;

export function FABBoxDetails({ value, onChange }) {
  return <div className="form-grid fab-box-fields">{[
    ['zone_name', 'Box name', 200], ['location', 'Location', 300],
    ['holder_name', 'Holder / driver name', 200], ['holder_phone', 'Contact phone', 30],
    ['asset_reference', 'Vehicle / equipment number', 100],
  ].map(([key, label, max]) => <Field key={key} label={label} required={key === 'zone_name'} maxLength={max}
    type={key === 'holder_phone' ? 'tel' : 'text'} value={value[key] || ''}
    onChange={event => onChange({ ...value, [key]: event.target.value })} />)}</div>;
}
