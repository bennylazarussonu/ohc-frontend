export function clinicalDate() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function ageFromDateOfBirth(dob, asOf = clinicalDate()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob || '')) return '';
  const birth = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(birth.getTime()) || birth.toISOString().slice(0, 10) !== dob || dob > asOf) return '';
  const [year, month, day] = dob.split('-').map(Number);
  const [currentYear, currentMonth, currentDay] = asOf.split('-').map(Number);
  return currentYear - year - Number(currentMonth < month || (currentMonth === month && currentDay < day));
}
