import { useState } from 'react';
import { FieldWording } from './field-wording.jsx';
import { Button, Field } from './components.jsx';
import { useDraftWording } from './wording-context.jsx';

export function TemplateNoteField({ template, defaultValue = '', onDraftChange, ...props }) {
  const text = useDraftWording();
  const [value, setValue] = useState(defaultValue);
  const shortcut = text(template);
  if (template.startsWith('fcacc.')) return <div><Field {...props} value={value} onChange={event => { setValue(event.target.value); onDraftChange?.(); }} />{shortcut && <Button variant="ghost" disabled={value === shortcut} onClick={() => {
    if (value.trim() && !window.confirm('Replace this note with your organisation wording?')) return;
    setValue(shortcut); onDraftChange?.();
  }}>Use organisation wording</Button>}</div>;
  return <FieldWording {...props} wordingKey={template} value={value} onChange={next => { setValue(next); onDraftChange?.(); }} shortcuts={[{ label: 'Use organisation wording', value: shortcut }]} />;
}
