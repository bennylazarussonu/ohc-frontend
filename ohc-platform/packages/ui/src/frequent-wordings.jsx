import { Button } from './components.jsx';
import { frequentOptions } from './frequent-wording-library.js';
import './frequent-wordings.css';

export function FrequentWordings({ library, wordingKey, variables, readings, outcome, value, onSelect }) {
  const options = frequentOptions(library, wordingKey, { variables, readings, outcome });
  if (!options.length) return null;
  const cohort = library.groups[wordingKey].cohort;
  return <section className="frequent-wordings" aria-label="Most used wording">
    <div className="frequent-wordings-heading"><strong>Most used</strong><span>{['Fit', 'Unfit'].includes(cohort) ? `${cohort} records · ` : ''}Source: {library.source_export}</span></div>
    <p className="section-note">Ranked by recorded uses. Review before applying.</p>
    <ol>{options.map(option => <li key={option.text}><Button variant="secondary" aria-pressed={value === option.text} onClick={() => onSelect(option.text)}><span>{option.text}</span><small>{option.count.toLocaleString()} {option.count === 1 ? 'use' : 'uses'}</small></Button></li>)}</ol>
  </section>;
}
