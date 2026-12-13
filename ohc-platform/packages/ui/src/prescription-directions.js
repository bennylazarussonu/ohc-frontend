export const prescriptionRoutes = ['Oral', 'External Usage', 'Gargle', 'Inhalation', 'Injection', 'Injection/Infusion', 'Instillation', 'Local', 'Mouthwall', 'Nasal', 'Per Rectal', 'Per Vaginum', 'Rectal/Vaginal', 'Topical', 'Transdermal'];
export const prescriptionFrequencies = [['OD', 'Once daily'], ['BID', 'Twice daily'], ['TID', '3 times daily'], ['stat', 'Once only'], ['PRN', 'As needed'], ['As directed', 'As directed']];
export const prescriptionDoseUnits = ['tablet', 'capsule', 'unit', 'mL', 'mg', 'g', 'drop', 'puff', 'sachet', 'application'];
const unitRouteDefaults = new Map([
  ['tablet', 'Oral'], ['capsule', 'Oral'], ['sachet', 'Oral'],
  ['puff', 'Inhalation'], ['application', 'Topical'],
]);
// Editable common defaults, never a substitute for a medicine-specific or reviewed route.
export const suggestedRouteForUnit = unit => unitRouteDefaults.get(unit) || '';
export function doseUnitChange(row, unit) {
  const change = { dose_unit: unit, quantity: '', _structured: true };
  if (!row.route_of_administration || row._route_source === 'unit') {
    change.route_of_administration = suggestedRouteForUnit(unit);
    change._route_source = change.route_of_administration ? 'unit' : '';
  }
  return change;
}
export function inferredDoseUnit(name) {
  if (/\b(tab(?:let)?s?)(?=[\s._-]|$)/i.test(name)) return 'tablet';
  if (/\b(cap(?:sule)?s?)(?=[\s._-]|$)/i.test(name)) return 'capsule';
  return '';
}
export function calculatedQuantity(row) {
  if (!['tablet', 'capsule', 'unit'].includes(row.dose_unit) || !(Number(row.dose) > 0)) return null;
  const frequency = { OD: 1, BID: 2, TID: 3, stat: 1 }[row.frequency];
  const days = row.frequency === 'stat' ? 1 : Number(row.days);
  if (!frequency || !(days > 0) || !Number.isInteger(days)) return null;
  const total = Math.round(Number(row.dose) * frequency * days * 1000000) / 1000000;
  return Number.isInteger(total) && total > 0 && total <= 1000000000 ? total : null;
}
export const supplyQuantity = row => row._structured ? calculatedQuantity(row) ?? row.quantity ?? '' : row.quantity || ({ OD: 1, BID: 2, TID: 3 }[row.frequency] && row.days ? { OD: 1, BID: 2, TID: 3 }[row.frequency] * Number(row.days) : '');
export const directionFields = row => ({ dose: row.dose ? Number(row.dose) : null, dose_unit: row.dose_unit || null,
  route_of_administration: row.route_of_administration || null, frequency: row.frequency || null,
  days: row.frequency === 'stat' ? null : row.days ? Number(row.days) : null,
  quantity: supplyQuantity(row) ? Number(supplyQuantity(row)) : null, instructions: row.instructions?.trim() || '' });
export function validDirections(row) {
  const f = directionFields(row);
  return f.dose > 0 && f.dose_unit && f.route_of_administration && f.frequency && (f.frequency === 'stat' || Number.isInteger(f.days) && f.days >= 1 && f.days <= 365) && Number.isInteger(f.quantity) && f.quantity >= 1 && f.quantity <= 1000000000;
}
export const frequencyLabel = value => prescriptionFrequencies.find(([key]) => key === value)?.[1] || value || 'Not recorded';
