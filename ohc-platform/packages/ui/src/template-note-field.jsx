import { useState } from 'react';
import { Button, Field } from './components.jsx';
import { useDraftWording } from './wording-context.jsx';

export function TemplateNoteField({ template, defaultValue = '', onDraftChange, ...props }) {
  const text = useDraftWording();
  const [value, setValue] = useState(defaultValue);
  const shortcut = text(template);
  return <div><Field {...props} value={value} onChange={event => { setValue(event.target.value); onDraftChange?.(); }} />{shortcut && <Button variant="ghost" disabled={value === shortcut} onClick={() => {
    if (value.trim() && !window.confirm('Replace this note with your organisation wording?')) return;
    setValue(shortcut); onDraftChange?.();
  }}>Use organisation wording</Button>}</div>;
}
