export const registerToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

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
    return { ...item, events, unit: item.unit || 'units', lastDate, lastQuantity, pending: Math.max(0, item.required_quantity - item.available_quantity) };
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
    ['Organisation', organisation?.name || 'Not recorded'],
    ['Project (current details)', organisation?.project_name || organisation?.project || 'Not recorded'],
    ['Box (current details)', zone.zone_name], ['Location (current details)', zone.location || 'Not recorded'],
    ['Holder (current details)', zone.holder_name || zone.custodian?.name || 'Not assigned'],
    ['Reporting period', `${period.from} to ${period.to}`], ['Generated', generated],
  ];
  const contents = rows.map((row, i) => {
    const batches = historicalBatches(row.events, period.to);
    const quantity = sum(batches, batch => batch.quantity);
    const usable = sum(batches, batch => batch.expiry_date && batch.expiry_date < period.to ? 0 : batch.quantity);
    const [lastDate, lastQuantity] = supplyByDate(row.events.filter(event => event.effective_date <= period.to))[0] || [];
    return [i + 1, row.medicine_name, row.category || 'Not recorded', row.unit, row.required_quantity, quantity, usable, Math.max(0, row.required_quantity - usable), lastQuantity ?? '', lastDate || '', [...new Set(batches.filter(batch => batch.quantity > 0).map(batch => batch.expiry_date || 'Not recorded'))].join('; '), usable < row.required_quantity ? 'Needs refill' : 'At / above target'];
  });
  const note = ['Standard quantities and organisation / holder details are current saved values; historical versions are not available. Balances use recorded batch movements through the period end.'];
  return [
    { name: 'Box contents', rows: [...metadata, note, [], ['S.No.', 'Item', 'Category', 'Unit', 'Standard QTY (current)', 'Recorded balance at period end', 'Usable at period end', 'Refill shortfall vs current standard', 'Last supplied', 'Last supply date', 'Expiry dates', 'Remarks'], ...contents], headerRow: 11, widths: [8, 42, 18, 12, 16, 20, 18, 22, 16, 18, 28, 22] },
    { name: 'Replacement register', rows: [...metadata, ['Completed supplies only. Opening stock is excluded. Transfers are not treated as consumption.'], [], ['Item', 'Unit', 'Standard QTY (current)', ...dates, 'Period total'], ...allRows.map(row => {
      const byDate = new Map(supplyByDate(row.events.filter(event => event.effective_date >= period.from && event.effective_date <= period.to)));
      return [row.medicine_name, row.unit, row.required_quantity ?? 'Historical item', ...dates.map(date => byDate.get(date) || 0), sum([...byDate.values()], value => value)];
    })], headerRow: 11, widths: [42, 12, 20, ...dates.map(() => 15), 16] },
  ];
}
