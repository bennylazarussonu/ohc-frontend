export const registerToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const registerHeaders = ['S.NO.', 'ITEM', 'CATEGORY', 'EXPIRY DATE', 'UNIT', 'QTY', 'DATE ON WHICH LAST-CHECKED/ REPLACED'];

export async function registerDetails(api, data, canReadCatalogue, cancelled = () => false) {
  const [history, checks] = await Promise.all([
    fetchRegisterHistory(api, data.zone.id, cancelled), api.request(`/fab/zones/${data.zone.id}/inspections`),
  ]);
  if (cancelled() || !history) return null;
  const catalogue = new Map(), ids = [...new Set(data.inventory.map(row => row.medicine_id))];
  let next = 0;
  if (canReadCatalogue) await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
    while (next < ids.length && !cancelled()) {
      const id = ids[next++];
      try { catalogue.set(id, await api.request(`/medicines/${id}`)); }
      catch (error) { if (![403,404].includes(error.status)) throw error; }
    }
  }));
  const checked = new Map();
  for (const inspection of checks.items || []) if (inspection.status === 'Verified' && inspection.submitted_at) {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(inspection.submitted_at));
    for (const item of inspection.items) checked.set(item.template_id, [...(checked.get(item.template_id) || []), date]);
  }
  return { history, inventory: data.inventory.map(row => ({ ...row, category: row.category || catalogue.get(row.medicine_id)?.category || '', check_dates: checked.get(row.template_id) || [] })) };
}

export function reportPeriod(mode, month, from, to, today = registerToday()) {
  if (mode === 'month') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < '1900-01' || month > today.slice(0, 7)) throw Error('Choose a recorded month up to the current month.');
    const [year, part] = month.split('-').map(Number);
    from = `${month}-01`;
    to = `${month}-${new Date(Date.UTC(year, part, 0)).getUTCDate()}`;
    if (to > today) to = today;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '') || from < '1900-01-01' || from > to || to > today || [from, to].some(value => new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value)) throw Error('Choose valid dates, with the end date no later than today.');
  if ((Date.parse(to) - Date.parse(from)) / 86400000 >= 366) throw Error('Choose a report period of at most 366 days.');
  return { from, to };
}

// Fetch the existing, company-scoped read API. Never silently export a partial ledger.
export async function fetchRegisterHistory(api, zoneId, cancelled = () => false) {
  const found = [], seen = new Set();
  let total;
  for (let page = 1; page <= 100; page++) {
    if (cancelled()) return null;
    const result = await api.post(`/fab/zones/${zoneId}/history/search`, { kind: 'all', visit_id: null, date_from: null, date_to: null, page, page_size: 100 });
    if (cancelled()) return null;
    if (!Number.isInteger(result.total) || result.total < 0 || result.total > 10000 || !Array.isArray(result.items)) throw Error('This register needs a complete history of at most 10,000 entries. Use Box history for the existing exports.');
    if (total !== undefined && result.total !== total) throw Error('Stock history changed while loading. Refresh the register.');
    total = result.total;
    for (const event of result.items) {
      if (!event.id || seen.has(event.id)) throw Error('Stock history changed while loading. Refresh the register.');
      seen.add(event.id); found.push(event);
    }
    if (found.length === total) return found;
    if (!result.items.length || found.length > total) throw Error('Stock history is incomplete. Refresh the register before downloading.');
  }
  throw Error('The register history limit was reached. Use Box history to narrow the period.');
}

const positiveSupply = event => event.kind === 'FAB_ALLOCATION' && event.signed_quantity > 0;
export function supplyByDate(events) {
  const dates = new Map();
  for (const event of events.filter(positiveSupply)) dates.set(event.effective_date, (dates.get(event.effective_date) || 0) + event.signed_quantity);
  return [...dates].sort(([a], [b]) => b.localeCompare(a));
}

export function registerRows(inventory, history) {
  return inventory.map(item => {
    const ids = new Set(item.batches.map(batch => batch.id));
    const events = history.filter(event => ids.has(event.batch_id));
    const [lastDate, lastQuantity] = supplyByDate(events)[0] || [];
    const opening = events.filter(event=>event.kind==='FAB_OPENING').map(event=>event.effective_date);
    const checkedDate = [item.last_checked, ...(item.check_dates || []), lastDate, ...opening].filter(Boolean).sort().at(-1) || '';
    const expiryDates = [...new Set(item.batches.filter(batch=>batch.quantity>0 && batch.expiry_date).map(batch=>batch.expiry_date))].sort();
    return { ...item, events, unit: item.unit || 'NO.', lastDate, lastQuantity, checkedDate, expiryDates, pending: Math.max(0, item.required_quantity - item.available_quantity) };
  });
}

const sum = (values, fn) => values.reduce((total, row) => total + fn(row), 0);
function historicalBatches(events, to) {
  const result = new Map();
  for (const event of [...events].sort((a, b) => a.recorded_at.localeCompare(b.recorded_at) || a.id.localeCompare(b.id))) {
    if (event.effective_date > to) continue;
    const previous = result.get(event.batch_id);
    result.set(event.batch_id, { ...event.stock, quantity: (previous?.quantity || 0) + event.signed_quantity });
  }
  return [...result.values()];
}

export function registerSheets({ inventory, history, zone, organisation, period, generated }) {
  const rows = registerRows(inventory, history);
  for (const row of rows) if (sum(row.events, event => event.signed_quantity) !== row.current_quantity) throw Error(`The stock history for ${row.medicine_name} does not reconcile with its recorded balance. Review Box history before exporting period balances.`);
  // Keep old/removed item history in the replacement sheet instead of dropping it.
  const known = new Set(inventory.flatMap(item => item.batches.map(batch => batch.id)));
  const old = new Map();
  for (const event of history) if (!known.has(event.batch_id)) {
    const name = event.stock.item_name;
    if (!old.has(name)) old.set(name, { medicine_name: name, events: [], unit: 'units' });
    old.get(name).events.push(event);
  }
  const allRows = [...rows, ...old.values()];
  const periodEvents = history.filter(event => event.effective_date >= period.from && event.effective_date <= period.to);
  const dates = [...new Set(periodEvents.filter(positiveSupply).map(event => event.effective_date))].sort();
  const code = zone.box_code || `FAB-${String(zone.number).padStart(5, '0')}`;
  const metadata = [
    ['First Aid Box Register', code],
    ['Organisation', organisation?.name || ''],
    ['Project (current details)', organisation?.project_name || organisation?.project || ''],
    ['Box (current details)', zone.zone_name], ['Location (current details)', zone.location || ''],
    ['Holder (current details)', zone.holder_name || zone.custodian?.name || ''],
    ['Reporting period', `${period.from} to ${period.to}`], ['Generated', generated],
  ];
  const contents = rows.map((row, i) => {
    const batches = historicalBatches(row.events, period.to);
    const checked = registerRows([{...row,batches:row.batches,last_checked:row.last_checked<=period.to?row.last_checked:'',check_dates:(row.check_dates || []).filter(date=>date<=period.to)}], row.events.filter(event=>event.effective_date<=period.to))[0].checkedDate;
    return [i + 1, row.medicine_name, row.category || '', [...new Set(batches.filter(batch => batch.quantity > 0 && batch.expiry_date).map(batch => batch.expiry_date))].sort().join('; '), row.unit, row.required_quantity, checked];
  });
  const note = ['QTY is the standard required quantity. Project, holder, category and standard quantities use current saved details. Dates are taken from saved stock entries and verified checks.'];
  return [
    { name: 'Box contents', rows: [...metadata, note, [], registerHeaders, ...contents], headerRow: 11, widths: [8, 48, 20, 24, 12, 10, 34] },
    { name: 'Replacement register', rows: [...metadata, ['Completed supplies only. Opening stock is excluded. Transfers are not treated as consumption.'], [], ['Item', 'Unit', 'Standard QTY (current)', ...dates, 'Period total'], ...allRows.map(row => {
      const byDate = new Map(supplyByDate(row.events.filter(event => event.effective_date >= period.from && event.effective_date <= period.to)));
      return [row.medicine_name, row.unit, row.required_quantity ?? 'Historical item', ...dates.map(date => byDate.get(date) || 0), sum([...byDate.values()], value => value)];
    })], headerRow: 11, widths: [42, 12, 20, ...dates.map(() => 15), 16] },
  ];
}
