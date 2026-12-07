// Deterministic presentation data only; never imported into clinical collections.
const series = {
  preemployment: [7, 10, 7, 3, 39, 8, 10, 6, 12, 14, 2, 7, 6, 10, 11, 5, 10, 12, 15, 4, 7, 1, 13, 10, 12, 6, 1, 1, 1, 1, 1],
  idrenewal: [5, 11, 11, 10, 16, 8, 2, 2, 11, 5, 7, 7, 9, 8, 3, 8, 11, 6, 6, 10, 10, 12, 2, 9, 8, 9, 5, 9, 1, 1, 4],
  opd: [5, 3, 6, 4, 24, 8, 4, 6, 4, 5, 1, 5, 2, 5, 7, 3, 3, 3, 1, 1, 1, 1, 4, 1, 4, 1, 1, 5, 1, 1, 1],
};

function days(from, to) {
  const start = Date.parse(`${from}T00:00:00Z`); const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || (end - start) / 86400000 >= 366) throw new Error('Choose an ordered period of at most 366 days.');
  return Array.from({ length: (end - start) / 86400000 + 1 }, (_, index) => new Date(start + index * 86400000).toISOString().slice(0, 10));
}

export function createDashboardDemo(asOf) {
  const first = new Date(`${asOf}T00:00:00Z`); first.setUTCDate(first.getUTCDate() - 30);
  const dates = days(first.toISOString().slice(0, 10), asOf);
  const entries = Object.fromEntries(Object.entries(series).map(([kind, counts]) => {
    let number = 0;
    return [kind, new Map(dates.map((date, index) => [date, Array.from({ length: counts[index] }, () => {
      number++;
      return { id: `demo-${kind}-${number}`, number, name: `Demo worker ${String(number).padStart(3, '0')}`, employee_id: `DEMO-${String(number).padStart(4, '0')}`, date,
        status: kind === 'preemployment' ? number > 249 ? 'Declared Unfit' : 'Declared Fit' : kind === 'opd' ? 'Finished' : 'Done' };
    })]))];
  }));
  return {
    report({ date_from, date_to }) {
      const selected = days(date_from, date_to);
      const trends = Object.fromEntries(Object.entries(entries).map(([kind, rows]) => [kind, selected.map(date => ({ date, count: rows.get(date)?.length || 0 }))]));
      const exams = selected.flatMap(date => entries.preemployment.get(date) || []);
      const fit = exams.filter(row => row.status === 'Declared Fit').length;
      const renewals = trends.idrenewal.reduce((sum, point) => sum + point.count, 0);
      const opds = trends.opd.reduce((sum, point) => sum + point.count, 0);
      return { date_from, date_to, preemployment: { total: exams.length, ongoing: 0, ready: 0, fit, unfit: exams.length - fit, cancelled: 0 }, renewals,
        opd: { total: opds, finished: opds, for_consultation: 0 }, workers: { active: 1988, expired: 2456, not_recorded: 0, as_of: asOf }, trends };
    },
    records({ kind, date, page = 1, page_size = 20, expected_count }) {
      if (!Object.hasOwn(entries, kind) || !Number.isInteger(page) || page < 1 || !Number.isInteger(page_size) || page_size < 1 || page_size > 100) throw new Error('Choose valid demo records and pagination.');
      const rows = entries[kind].get(date) || [];
      return { total: rows.length, page, page_size, changed_since_chart: expected_count !== undefined && expected_count !== rows.length, items: rows.slice((page - 1) * page_size, page * page_size) };
    },
  };
}
