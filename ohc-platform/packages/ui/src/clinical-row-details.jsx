import { useState } from 'react';
import { Button } from './components.jsx';

export function ClinicalRowDetails({ name }) {
  const [expanded, setExpanded] = useState(false);
  return <Button variant="ghost" className="clinical-row-details" aria-label={`${expanded ? 'Hide' : 'Show'} details for ${name}`} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? 'Less' : 'Details'}</Button>;
}
