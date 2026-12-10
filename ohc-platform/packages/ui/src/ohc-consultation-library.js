import { renderWording, wordingDefaults } from './wording-library.js';
const defaultText = (key, values) => renderWording(wordingDefaults[key], values);

// Proposed OHC wording for clinician review. Selecting a complaint never selects
// a diagnosis, examination finding, medicine or fitness decision.
export const OHC_COMPLAINT_GROUPS = [
  { id: 'pain', label: 'Back & limb pain', icon: 'body', sites: ['construction', 'chemical'],
    complaints: ['Lower-back pain', 'Neck pain', 'Shoulder pain', 'Wrist pain', 'Knee pain'],
    activities: ['Lifting material', 'Repetitive work', 'Prolonged standing', 'Away from work', 'Unsure'],
    assessments: ['Low back pain', 'Musculoskeletal pain', 'Lumbar strain'] },
  { id: 'breathing', label: 'Breathing', icon: 'wind', sites: ['construction', 'chemical'],
    complaints: ['Cough', 'Wheezing', 'Breathlessness', 'Chest tightness'],
    activities: ['Dust exposure', 'Fume exposure', 'Chemical handling', 'Away from work', 'Unsure'],
    assessments: ['Cough', 'Wheeze', 'Asthma'] },
  { id: 'skin', label: 'Skin / contact', icon: 'hand', sites: ['construction', 'chemical'],
    complaints: ['Itching', 'Redness', 'Cracked skin', 'Rash', 'Burning skin'],
    activities: ['Chemical contact', 'Wet work', 'Glove use', 'Away from work', 'Unsure'],
    assessments: ['Skin irritation', 'Contact dermatitis', 'Rash'] },
  { id: 'eye', label: 'Eye complaint', icon: 'eye', sites: ['construction', 'chemical'],
    complaints: ['Eye irritation', 'Redness of eye', 'Watering of eye', 'Eye pain', 'Foreign-body sensation'],
    activities: ['Welding work', 'Dust exposure', 'Chemical splash', 'Away from work', 'Unsure'],
    assessments: ['Eye irritation', 'Eye pain', 'Conjunctivitis'] },
  { id: 'heat', label: 'Heat / exertion', icon: 'sun', sites: ['construction', 'chemical'],
    complaints: ['Dizziness', 'Weakness', 'Headache', 'Muscle cramps', 'Nausea'],
    activities: ['Outdoor work', 'Work near a heat source', 'Heavy physical work', 'Away from work', 'Unsure'],
    assessments: ['Dizziness', 'Muscle cramps', 'Heat exhaustion'] },
  { id: 'injury', label: 'Injury', icon: 'bandage', sites: ['construction', 'chemical'],
    complaints: ['Cut', 'Abrasion', 'Burn', 'Limb pain', 'Swelling'],
    activities: ['Handling material', 'Fall', 'Tool or machine use', 'Away from work', 'Unsure'],
    assessments: ['Abrasion', 'Laceration', 'Contusion'] },
  { id: 'exposure', label: 'Exposure incident', icon: 'flask', sites: ['chemical'],
    complaints: ['Eye irritation', 'Skin irritation', 'Cough', 'Nausea', 'Dizziness'],
    activities: ['Chemical splash', 'Fume release', 'Spill clean-up', 'Other exposure', 'Unsure'],
    assessments: ['Eye irritation', 'Skin irritation', 'Cough'] },
  { id: 'hearing', label: 'Hearing / noise', icon: 'ear', sites: ['construction', 'chemical'],
    complaints: ['Ringing in ears', 'Hearing difficulty', 'Ear discomfort'],
    activities: ['Loud-noise event', 'Work in a noisy area', 'Away from work', 'Unsure'],
    assessments: ['Tinnitus', 'Hearing difficulty', 'Ear pain'] },
  { id: 'fatigue', label: 'Fatigue / sleep', icon: 'moon', sites: ['construction', 'chemical'],
    complaints: ['Fatigue', 'Sleep difficulty', 'Headache', 'Stress-related concern'],
    activities: ['Night shift', 'Extended shift', 'Change in shift pattern', 'Away from work', 'Unsure'],
    assessments: ['Fatigue', 'Sleep disturbance', 'Headache'] },
  { id: 'followup', label: 'Follow-up', icon: 'calendar', sites: ['construction', 'chemical'],
    complaints: ['BP review', 'Diabetes review', 'Asthma review', 'Injury follow-up', 'Return-to-work review'],
    activities: ['Return after leave', 'Medication review', 'Scheduled review', 'Other'],
    assessments: ['Hypertension follow-up', 'Diabetes follow-up', 'Asthma follow-up'] },
  { id: 'illness', label: 'Other illness', icon: 'thermometer', sites: ['construction', 'chemical'],
    complaints: ['Fever', 'Sore throat', 'Abdominal discomfort', 'Loose stools', 'Headache'],
    activities: ['During work', 'Away from work', 'Unsure'],
    assessments: ['Fever', 'Sore throat', 'Abdominal pain'] },
];

export const OHC_DURATIONS = ['Since today', '1 day', '2 days', '3 days', '1 week', 'More than a week'];
export const OHC_WORK_LINKS = ['Suspected work link', 'Aggravated by work', 'No link identified', 'Established work link'];
export const DEFAULT_SHORTCUT_PREFERENCES = { enabled: true, site: 'both', favourites: ['pain', 'breathing', 'skin'] };
const preferred = { both: ['pain', 'breathing', 'skin', 'injury', 'heat'], construction: ['pain', 'eye', 'heat', 'injury'], chemical: ['breathing', 'skin', 'eye', 'exposure'] };

export function orderedComplaintGroups(site = 'both') {
  const groups = OHC_COMPLAINT_GROUPS.filter(group => site === 'both' || group.sites.includes(site));
  const first = preferred[site] || preferred.both;
  return [...first.map(id => groups.find(group => group.id === id)).filter(Boolean), ...groups.filter(group => !first.includes(group.id))];
}

export function shortcutPreferenceKey(session) {
  return `ohc:consultation-shortcuts:v1:${session?.organisation?.id || session?.organisation?.name || 'ohc'}:${session?.user?.id || session?.user?.username || 'current-user'}`;
}

export function readShortcutPreferences(key) {
  try {
    const stored = JSON.parse(localStorage.getItem(key));
    return {
      enabled: typeof stored?.enabled === 'boolean' ? stored.enabled : true,
      site: Object.hasOwn(preferred, stored?.site) ? stored.site : 'both',
      favourites: Array.isArray(stored?.favourites) ? [...new Set(stored.favourites)].filter(id => OHC_COMPLAINT_GROUPS.some(group => group.id === id)) : [...DEFAULT_SHORTCUT_PREFERENCES.favourites],
    };
  } catch { return { ...DEFAULT_SHORTCUT_PREFERENCES, favourites: [...DEFAULT_SHORTCUT_PREFERENCES.favourites] }; }
}

export function complaintWording({ symptoms = [], duration = '', activity = '' }, text = defaultText) {
  if (!symptoms.length) return '';
  const durationText = !duration ? '' : duration === 'Since today' ? text('opd.duration_today') : text('opd.duration_other', { duration: duration.toLowerCase() });
  let result = text('opd.complaint', { symptoms: symptoms.join(', '), duration: durationText });
  if (activity === 'Unsure') result += text('opd.activity_unsure');
  else if (activity === 'Away from work') result += text('opd.activity_away');
  else if (activity) result += text('opd.activity', { activity: activity.toLowerCase() });
  return result;
}

export function assessmentWording(names, status = 'Provisional', workLink = '', text = defaultText) {
  if (!names.length) return '';
  return text('opd.assessment', { status, assessments: [...new Set(names)].join('; '), work_relationship: workLink ? text('opd.work_relationship', { work_link: workLink.toLowerCase() }) : '' });
}

function blockPositions(value, block) {
  const positions = [];
  let start = 0, found;
  while (block && (found = value.indexOf(block, start)) !== -1) {
    const end = found + block.length;
    if ((found === 0 || value[found - 1] === '\n') && (end === value.length || value[end] === '\n')) positions.push(found);
    start = found + 1;
  }
  return positions;
}

export function appendClinicalWording(value, addition, limit = 3000) {
  if (!addition || blockPositions(value, addition).length) return { value, changed: false };
  const next = value ? `${value}${value.endsWith('\n') ? '' : '\n'}${addition}` : addition;
  if (next.length > limit) return { value, changed: false, error: `This would exceed ${limit} characters. Shorten the note before adding more wording.` };
  return { value: next, changed: true };
}

// Update only the exact block this editor previously inserted. Changed or
// ambiguous wording is held for an explicit append, never overwritten.
export function updateComplaintWording(value, previous, next) {
  if (!previous) return appendClinicalWording(value, next);
  const positions = blockPositions(value, previous);
  if (positions.length !== 1) return { value, changed: false, needsReview: !!next };
  const index = positions[0];
  let updated = value.slice(0, index) + next + value.slice(index + previous.length);
  if (!next) {
    if (index === 0 && updated.startsWith('\n')) updated = updated.slice(1);
    else if (index > 0 && updated[index - 1] === '\n' && (index === updated.length || updated[index] === '\n')) updated = updated.slice(0, index - 1) + updated.slice(index);
  }
  if (updated.length > 3000) return { value, changed: false, error: 'This would exceed 3000 characters. Shorten the note before adding more wording.' };
  return { value: updated, changed: updated !== value };
}
