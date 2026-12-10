import { renderWording, wordingDefaults } from './wording-library.js';
import { bodyLocationLabel } from './body-location-language.js';
// Surface keys remain compatible with existing saved annotations.
export const bodyViewLabels = { front: 'Anterior', back: 'Posterior', left: 'Left lateral', right: 'Right lateral' };
const capitalise = value => value.charAt(0).toUpperCase() + value.slice(1);
export function bodyRegionLabel(region) {
 if (!region) return '';
 const [view, side, ...part] = region.split('-');
 if (!['front','back'].includes(view)) return '';
 const surface = view === 'front' ? 'anterior' : 'posterior';
 if (side === 'head') return `${capitalise(surface)} head`;
 if (side === 'chest') return `${capitalise(surface)} thorax`;
 if (side === 'abdomen') return view === 'front' ? 'Anterior abdomen' : 'Lumbar and sacral regions';
 const limb = { 'upper-arm':'arm', forearm:'forearm', hand:'hand', thigh:'thigh', shin:'leg', foot:'foot' }[part.join('-')];
 return ['left','right'].includes(side) && limb ? `${capitalise(side)} ${surface} ${limb}` : '';
}
const slug = label => label.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/-$/,'');
const option = label => ({ id: slug(label), label });
const paired = names => names.flatMap(name => ['Right','Left'].map(side => `${side} ${name}`));
const trunkSites = {
 'front-head': [
  'Midline frontal region', ...paired(['frontal region','temporal region','supraorbital region','upper eyelid','lower eyelid']),
  'Nasal dorsum','Nasal tip', ...paired(['nasal ala','buccal region']), 'Philtrum', ...paired(['upper lip','lower lip']), 'Mental region',
  ...paired(['auricular helix','auricular antihelix','auricular concha','auricular lobule','temporal scalp','parietal scalp']),
 ],
 'back-head': ['Occipital scalp', ...paired(['parietal scalp','retroauricular region'])],
 'front-chest': ['Midline anterior cervical region', ...paired(['lateral cervical region','supraclavicular region','infraclavicular region']), 'Sternal region', ...paired(['anterior chest wall','lateral chest wall','axillary region','costal margin'])],
 'back-chest': ['Midline posterior cervical region','Interscapular region', ...paired(['posterior cervical region','scapular region','supraspinous scapular region','infraspinous scapular region','infrascapular region','thoracic paraspinal region','posterior deltoid region'])],
 'front-abdomen': ['Epigastric region','Supraumbilical region','Infraumbilical region', ...paired(['periumbilical region','upper abdominal region','lower abdominal region','flank','lateral abdominal region','iliac region'])],
 'back-abdomen': [...paired(['lumbar paraspinal region','iliac crest region']), 'Midline sacral region'],
};
export function bodySiteOptions(region) {
 if (trunkSites[region]) return trunkSites[region].map(option);
 if (!bodyRegionLabel(region)) return [];
 const [view, side, ...words] = region.split('-'), posterior = view === 'back', part = words.join('-');
 const names = {
  'upper-arm': posterior ? ['posterior deltoid region','posterior arm','lateral arm','medial arm','olecranon region'] : ['anterior deltoid region','anterior arm','lateral arm','medial arm','antecubital fossa'],
  forearm: posterior ? ['posterior forearm','radial forearm','ulnar forearm','olecranon region','dorsal wrist'] : ['anterior forearm','radial forearm','ulnar forearm','antecubital fossa','volar wrist'],
  hand: [posterior ? 'dorsum of hand' : 'palm', 'radial wrist','ulnar wrist','thumb','index finger','middle finger','ring finger','little finger'],
  thigh: [posterior ? 'posterior thigh' : 'anterior thigh','medial thigh','lateral thigh',posterior ? 'popliteal fossa' : 'patellar region'],
  shin: [posterior ? 'posterior leg' : 'anterior leg','medial leg','lateral leg',posterior ? 'popliteal fossa' : 'tibial tuberosity','medial malleolar region','lateral malleolar region', ...(posterior ? ['Achilles tendon region'] : [])],
  foot: ['dorsum of foot','plantar surface of foot','medial border of foot','lateral border of foot','calcaneal region','great toe','second toe','third toe','fourth toe','little toe'],
 }[part] || [];
 return names.map(name => option(`${capitalise(side)} ${name}`));
}
export function bodyMarkDescription({ region, site, markType = 'mole', colour = '', size = '', note = '', location = '' }, template = wordingDefaults['identification.description']) {
 const place = location.trim() || bodySiteOptions(region).find(value => value.id === site)?.label || bodyRegionLabel(region);
 if (!place) return '';
 return renderWording(template, { mark: `A ${colour.trim() ? colour.trim().toLowerCase() + ' ' : ''}${markType === 'other' ? 'mark' : markType}`, location: bodyLocationLabel(place).toLowerCase(), details: `${size.trim() ? ', approximately ' + size.trim() : ''}${note.trim() ? ', ' + note.trim().replace(/[.]+$/,'') : ''}` });
}
