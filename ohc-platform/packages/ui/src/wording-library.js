import catalogue from '../../../backend/app/wording_catalog.json';

export const wordingCatalogue = catalogue;
export const wordingDefaults = Object.fromEntries(catalogue.map(item => [item.key, item.default]));
export const renderWording = (text, values = {}) => text.replace(/\{([^{}]*)\}/g, (token, key) => Object.hasOwn(values, key) ? String(values[key]) : token);
export const documentWording = (record, key, legacy = wordingDefaults[key]) => record?.document_wording?.[key] ?? legacy ?? '';
export const previewValues = {
  worker_identity: 'Sample Worker (Employee ID: EMP-001)', worker_name: 'Sample Worker', exam_date: '10/12/2026', duties: ' as Driver',
  symptoms: 'Lower-back pain', duration: ' for 2 days', activity: 'lifting material', status: 'Provisional', assessments: 'Musculoskeletal pain',
  work_relationship: ' Work relationship: suspected work link.', work_link: 'suspected work link',
  distance_right: '6/6', distance_left: '6/9', near_right: 'N6', near_left: 'N8',
  mark: 'A mole', location: 'left shoulder', details: ', brown', indent_code: 'IND-001',
};
