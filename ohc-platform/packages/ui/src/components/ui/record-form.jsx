import { useId, useState } from 'react';
import { Button, Field, Notice } from '../../components.jsx';
import { FormDialog } from './form-dialog.jsx';

export function RecordForm({ title, description, fields, initial = {}, onSave, onClose, onSaved, children, submitLabel = 'Save' }) {
  const id = useId(); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [saved, setSaved] = useState(null);
  return <FormDialog title={title} description={description} busy={busy} finished={!!saved} onClose={saved ? () => onSaved(saved) : onClose} footer={close => <><Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button><Button form={id} type="submit" disabled={busy}>{busy ? 'Saving…' : submitLabel}</Button></>}>
    <form id={id} onSubmit={async event => { event.preventDefault(); if (busy) return; const data = Object.fromEntries(new FormData(event.currentTarget)); fields.filter(field => field.type === 'number').forEach(field => { if (!field.decimal) data[field.name] = Number(data[field.name]); }); setBusy(true); setError(''); try { setSaved(await onSave(data)); } catch (failure) { setError(failure.message); } finally { setBusy(false); } }}>
      <fieldset disabled={busy || !!saved} className="form-dialog-fields"><div className="form-grid">{fields.map(({ options, decimal: _decimal, ...field }) => <Field key={field.name} required {...field} defaultValue={initial[field.name] ?? field.defaultValue ?? ''}>{options?.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Field>)}</div>{children}</fieldset><Notice>{error}</Notice>
    </form>
  </FormDialog>;
}

