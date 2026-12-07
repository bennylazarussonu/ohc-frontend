// Proposals from printed text, never identity verification or inferred employment details.
const clean = text => text.replace(/\s+/g, ' ').replace(/^[\s:;,|]+|[\s:;,|]+$/g, '').trim();
const header = /government|india|identification|authority|aadhaar|aadhar|uidai|address|birth|\bdob\b|\byob\b|female|\bmale\b|www\.|@|^name$/i;

function printedDate(text) {
  const match = text.match(/\b(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*((?:19|20)\d{2})\b/);
  if (!match) return null;
  const [, day, month, year] = match, date = new Date(Date.UTC(+year, +month - 1, +day));
  return date.getUTCFullYear() === +year && date.getUTCMonth() === +month - 1 && date.getUTCDate() === +day && date <= new Date()
    ? `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}` : null;
}

export function parseAadhaarText(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map(clean).filter(Boolean), fields = {}, notes = [];
  const birthIndex = lines.findIndex(line => /\bdob\b|date\s*of\s*birth|year\s*of\s*birth|\byob\b/i.test(line));
  if (birthIndex >= 0) {
    const birthText = lines.slice(birthIndex, birthIndex + 2).join(' '), dob = printedDate(birthText);
    if (dob) fields.dob = dob;
    else {
      const year = birthText.match(/\b(?:19|20)\d{2}\b/)?.[0];
      notes.push(year ? `Only birth year ${year} was read. Confirm the full date of birth.` : 'The date of birth needs checking against the card.');
    }
  }
  const genderLine = lines.find(line => /\b(?:female|male|other)\b/i.test(line) && !/address|s\/o|c\/o/i.test(line));
  const gender = genderLine?.match(/\b(female|male|other)\b/i)?.[1];
  if (gender) fields.gender = gender.toUpperCase();
  const nameEnd = birthIndex >= 0 ? birthIndex : lines.findIndex(line => line === genderLine);
  const names = lines.slice(0, nameEnd >= 0 ? nameEnd : 0).map(line => clean(line.replace(/[^A-Za-z .'-]/g, ' ')))
    .filter(line => line.length >= 3 && line.length <= 120 && /[A-Za-z]{2}/.test(line) && !header.test(line));
  if (names.length) fields.name = names.at(-1);
  const numbers = [...new Set(lines.flatMap(line => [...line.matchAll(/\b[2-9]\d{3}[ \t-]*\d{4}[ \t-]*\d{4}\b/g)].map(match => match[0].replace(/\D/g, ''))))];
  if (numbers.length === 1) fields.aadhar_no = numbers[0];
  else if (numbers.length > 1) notes.push('More than one Aadhaar number was read. Enter the correct number from the original card.');
  const addressIndex = lines.findIndex(line => /\baddress\s*[:.]/i.test(line));
  if (addressIndex >= 0) {
    const addressLines = [];
    for (const line of lines.slice(addressIndex)) {
      if (/uidai|www\.|@|^1947$/.test(line) || /\b\d{4}[ \t]+\d{4}[ \t]+\d{4}\b/.test(line)) break;
      const value = line.replace(/^.*?\baddress\s*[:.]\s*/i, '');
      addressLines.push(value);
      if (/\b\d{6}\b/.test(value)) break;
    }
    const address = clean(addressLines.join(', '));
    if (address && address.length > 8) fields.residence = address.slice(0, 500);
    const father = address.match(/\b(?:S\s*\/\s*O|D\s*\/\s*O)\s*[:.]?\s*([A-Za-z][A-Za-z .'-]{2,119}?)(?=,|\d|$)/i)?.[1];
    if (father) fields.fathers_name = clean(father);
  }
  return {fields, source: 'Photo text', signature_verified: false, notes};
}

export function mergeIdentityPreviews(previews) {
  const usable = previews.filter(Boolean), numbers = new Set(usable.map(item => item.fields?.aadhar_no).filter(Boolean));
  if (numbers.size > 1) { const error = new Error('The photos show different Aadhaar numbers. Choose the front and back of the same card.'); error.name = 'IdentityConflictError'; throw error; }
  const fields = {}, notes = [...new Set(usable.flatMap(item => item.notes || []))];
  for (const item of [...usable].sort((a, b) => Number(!!b.signature_verified) - Number(!!a.signature_verified))) {
    for (const [key, value] of Object.entries(item.fields || {})) {
      if (!value) continue;
      if (fields[key] && fields[key] !== value && ['name', 'dob'].includes(key)) notes.push(`The ${key === 'dob' ? 'date of birth' : 'name'} differs between the scans. Check the original card before applying.`);
      if (!fields[key]) fields[key] = value;
    }
  }
  const signature_verified = usable.length > 0 && usable.every(item => item.signature_verified);
  if (!signature_verified && usable.some(item => item.source === 'Photo text')) notes.unshift('Text was read from the photo. Check every field against the card; OCR does not verify Aadhaar identity.');
  return {fields, notes: [...new Set(notes)], signature_verified, source: usable.map(item => item.source).filter(Boolean).join(' + ')};
}
