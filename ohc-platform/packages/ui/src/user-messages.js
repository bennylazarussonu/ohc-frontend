const labels = {
  name: 'Name', employee_id: 'Employee ID', fathers_name: 'Father’s name', aadhar_no: 'Aadhaar number', phone_no: 'Phone number',
  contractor_name: 'Agency', contractor: 'Agency', designation: 'Designation / occupation', dob: 'Date of birth', date_of_joining: 'Joining date', identification_marks: 'Identification marks',
  username: 'Username', password: 'Password', current_password: 'Current password', new_password: 'New password', role: 'Access role',
  worker_id: 'Worker', treating_doctor_id: 'Treating Doctor', examiner_id: 'Medical examiner', user_id: 'Account', medicine_id: 'Medicine', supplier_id: 'Pharmacy',
  presenting_complaint: 'Presenting complaint', exam_findings_and_clinical_notes: 'Clinical notes', investigations_recommended: 'Investigations', further_advice: 'Further advice', referral_advice: 'Referral advice',
  medicine_name: 'Medicine', route_of_administration: 'Route', frequency: 'Frequency', days: 'Days', weight: 'Weight', temperature: 'Temperature', heart_rate: 'Heart rate', blood_pressure: 'Blood pressure', spo2: 'SpO₂',
  date_from: 'From date', date_to: 'To date', from_date: 'From date', to_date: 'To date', previous_renewal_date: 'Previous renewal date',
  manufacturer_batch: 'Manufacturer batch', expiry_date: 'Expiry date', pack_size: 'Units per pack', unit_price: 'Rate', unit_cost: 'Cost per unit', gst_rate: 'GST rate', gst_percent: 'GST rate', discount_percent: 'Discount',
  invoice_number: 'Invoice number', invoice_date: 'Invoice date', gst_total: 'GST total', total: 'Total', quantity: 'Quantity', available_quantity: 'Quantity',
  legal_name: 'Legal business name', gstin: 'GSTIN', state_code: 'GST state code', drug_licence: 'Drug licence', pharmacy_mode: 'Pharmacy type',
};
const automaticFields = new Set(['version', 'worker_version', 'medicine_version', 'batch_version', 'zone_version', 'request_key', 'request_id', 'confirmation_key', 'review_token']);
const containers = new Set(['body', 'query', 'path', 'candidate', 'new_worker', 'findings', 'clinical']);
const groups = { items: 'Item', lines: 'Item', prescriptions: 'Medicine', supplier_ids: 'Pharmacy' };

export function fieldLabel(field = '') {
  const parts = String(field).split('.').filter(part => !containers.has(part));
  const result = [];
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (groups[part] && /^\d+$/.test(parts[index + 1] || '')) { result.push(`${groups[part]} ${Number(parts[index + 1]) + 1}`); index += 1; }
    else if (/^\d+$/.test(part)) result.push(`Entry ${Number(part) + 1}`);
    else if (part === 'medicine_name' && parts.includes('prescriptions')) result.push('Name and dose');
    else result.push(labels[part] || part.replaceAll('_', ' ').replace(/\b(id|gst|mrp|gstin|ip|opd|ohc|ioc)\b/gi, value => value.toUpperCase()).replace(/^./, value => value.toUpperCase()));
  }
  return result.join(' — ');
}

export function userMessage(message) {
  if (typeof message !== 'string') return '';
  const text = message.replace(/^Value error,\s*/i, '').trim();
  if (text === 'Field required') return 'This field is required.';
  if (text === 'Extra inputs are not permitted') return 'This form has changed. Refresh the details and try again.';
  if (/^Input should be a valid integer/.test(text)) return 'Enter a whole number.';
  if (/^Input should be a valid (number|decimal)/.test(text)) return 'Enter a number.';
  if (/^Input should be a valid date/.test(text)) return 'Enter a valid date.';
  if (/^Input should be '/.test(text)) return 'Choose one of the available options.';
  if (/^String should match pattern/.test(text)) return 'Check this value and try again.';
  if (text === 'String should have at least 1 characters' || text === 'String should have at least 1 character') return 'Enter a value.';
  if (/^String should have at least (\d+) characters?$/.test(text)) return text.replace(/^String should have at least (\d+) characters?$/, 'Enter at least $1 characters.');
  if (/^String should have at most (\d+) characters?$/.test(text)) return text.replace(/^String should have at most (\d+) characters?$/, 'Use no more than $1 characters.');
  if (/^Input should be (greater|less) than/.test(text)) return text.replace(/^Input should be/, 'Enter a value').replace(/\.?$/, '.');
  if (text === 'The selected central batch is unavailable or changed. Select its current version.') return 'This stock batch has changed. Refresh the available stock and select it again.';
  if (text === 'This confirmation key belongs to another upload review.') return 'This upload review is no longer current. Preview the file again before confirming.';
  if (text === 'This FAB request already saved different details. Recover it unchanged or review its saved history.') return 'A previous first aid box save needs confirmation. Confirm that save or check its history before changing the details.';
  if (text === 'This dispensing request was already saved. Retry the unchanged request to open it.') return 'This dispensing has already been saved. Confirm the save to open its result.';
  if (text === 'This reconciliation request was already recorded. Retry the unchanged request to recover it.') return 'This stock count has already been saved. Confirm the save to open its result.';
  if (text === 'This stock batch already has a daily verification. Retry the unchanged request or reload its saved observation.') return 'This batch has already been checked today. Confirm the save or refresh to view the recorded check.';
  if (text === 'Existing worker selection requires its current version') return 'Refresh the selected worker’s details and try again.';
  return text;
}

export function apiErrorMessage(data, fallback = 'Unable to complete the request. Please try again.') {
  if (Array.isArray(data?.errors) && data.errors.length) {
    return [...new Set(data.errors.map(error => {
      const parts = String(error.field || '').split('.');
      if (parts.some(part => automaticFields.has(part))) return 'This form is out of date. Refresh the details and try again.';
      const label = fieldLabel(error.field), message = userMessage(error.message) || 'Check this value.';
      return label ? `${label}: ${message}` : message;
    }))].join(' ');
  }
  return userMessage(typeof data?.detail === 'object' ? data.detail?.message : data?.detail) || fallback;
}
