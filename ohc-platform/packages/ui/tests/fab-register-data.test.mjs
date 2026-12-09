import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchRegisterHistory, registerDetails, registerHeaders, registerRows, registerSheets, reportPeriod } from '../src/fab-register-data.js';
import { registerWorkbook } from '../src/fab-register-workbook.js';

const item = { template_id: 't1', medicine_name: 'Paracetamol', unit: 'tablets', required_quantity: 10, current_quantity: 11, available_quantity: 9, expired_quantity: 2, batches: [{ id: 'b1' }, { id: 'b2' }] };
const event = (id, day, kind, quantity, batch = 'b1') => ({ id, batch_id: batch, effective_date: day, recorded_at: day + 'T09:00:00Z', kind, signed_quantity: quantity, stock: { item_name: 'Paracetamol', expiry_date: batch === 'b2' ? '2026-11-30' : '2027-01-31' } });
const history = [event('1', '2026-11-01', 'FAB_OPENING', 10), event('2', '2026-12-02', 'FAB_CONSUMPTION', -4), event('3', '2026-12-02', 'FAB_ALLOCATION', 4), event('4', '2026-12-09', 'FAB_ALLOCATION', 2), event('5', '2026-12-09', 'FAB_ALLOCATION', 2, 'b2'), event('6', '2026-12-10', 'FAB_CONSUMPTION', -3)];
const args = { inventory: [item, { ...item, template_id: 'empty', medicine_name: 'Scissors', batches: [], current_quantity: 0, available_quantity: 0 }], history, zone: { number: 1, box_code: 'Z1', zone_name: 'Driver box', location: '=SUM(A1:A5)', holder_name: 'Driver' }, organisation: { name: 'Company A' }, period: { from: '2026-12-01', to: '2026-12-09' }, generated: '2026-12-09T12:00:00Z' };

test('latest completed supply sums split batches on the same day and excludes opening / use', () => {
  const [row] = registerRows([item], history);
  assert.equal(row.lastDate, '2026-12-09'); assert.equal(row.lastQuantity, 4); assert.equal(row.pending, 1); assert.equal(row.required_quantity, 10);
  assert.equal(registerRows([item], [history[0]])[0].lastQuantity, undefined);
});
test('empty items stay present, with no manufactured supply date or quantity', () => {
  const rows = registerRows(args.inventory, []);
  assert.equal(rows.length, 2); assert.equal(rows[1].pending, 10); assert.equal(rows[1].lastDate, undefined);
});
test('month / fortnight boundaries include month-end leap days and cap the current month', () => {
  assert.deepEqual(reportPeriod('month', '2024-02', '', '', '2026-12-09'), { from: '2024-02-01', to: '2024-02-29' });
  assert.deepEqual(reportPeriod('month', '2026-12', '', '', '2026-12-09'), { from: '2026-12-01', to: '2026-12-09' });
  assert.deepEqual(reportPeriod('range', '', '2026-11-01', '2026-11-15'), { from: '2026-11-01', to: '2026-11-15' });
  assert.throws(() => reportPeriod('month', '2027-01', '', '', '2026-12-09'));
  assert.throws(() => reportPeriod('range', '', '2026-12-09', '2026-12-01'));
});
test('export reconstructs end-of-period balances, includes zeros, and separates initial stock', () => {
  const sheets = registerSheets(args), row = sheets[0].rows[11];
  assert.equal(row[5], 10); assert.equal(row[6], '2026-12-09');
  assert.deepEqual(sheets[0].rows[10], registerHeaders); assert.equal(sheets[0].rows[12][5], 10);
  const replacement = sheets[1]; assert.deepEqual(replacement.rows[10].slice(3), ['2026-12-02', '2026-12-09', 'Period total']);
  assert.deepEqual(replacement.rows[11].slice(3), [4, 4, 8]);
  assert.match(sheets[0].rows[8][0], /current saved details/);
  assert.doesNotMatch(JSON.stringify(sheets), /Not recorded/);
});
test('historical-only items are retained in the replacement export', () => {
  const old = event('old', '2026-12-05', 'FAB_ALLOCATION', 3, 'old-batch'); old.stock.item_name = 'Previous item';
  const sheets = registerSheets({ ...args, history: [...history, old] });
  assert.equal(sheets[1].rows.at(-1)[0], 'Previous item'); assert.equal(sheets[1].rows.at(-1).at(-1), 3);
});
test('period export rejects missing movements instead of inventing a zero historical balance', () => {
  assert.throws(() => registerSheets({ ...args, history: [] }), /does not reconcile/);
});
test('category reuses the saved medicine; only verified checks contribute to the last checked date', async () => {
  const calls=[];
  const api={post:async()=>({total:history.length,items:history}),request:async path=>{calls.push(path);return path.endsWith('/inspections')?{items:[{status:'Pending',submitted_at:'2026-12-20T08:00:00Z',items:[{template_id:'t1'}]},{status:'Verified',submitted_at:'2026-12-10T22:00:00Z',items:[{template_id:'t1'}]}]}:{category:'Saved category'};}};
  const loaded=await registerDetails(api,{zone:{id:'z'},inventory:[{...item,medicine_id:'m'}]},true);
  const [row]=registerRows(loaded.inventory,loaded.history);
  assert.equal(row.category,'Saved category');assert.equal(row.checkedDate,'2026-12-11');assert.equal(row.lastDate,'2026-12-09');
  assert.ok(calls.includes('/medicines/m'));
  const limited=await registerDetails(api,{zone:{id:'z'},inventory:[{...item,medicine_id:'m'}]},false);
  assert.equal(limited.inventory[0].category,'');
});
test('history fetch reads all pages and refuses duplicates, changed totals and truncated ledgers', async () => {
  const calls = [];
  const api = { post: async (path, body) => { calls.push({ path, body }); return { total: 2, items: body.page === 1 ? [history[0]] : [history[1]] }; } };
  assert.equal((await fetchRegisterHistory(api, 'zone-a')).length, 2); assert.equal(calls.length, 2); assert.ok(calls.every(call => call.path.includes('zone-a') && call.body.kind === 'all'));
  await assert.rejects(fetchRegisterHistory({ post: async () => ({ total: 2, items: [history[0]] }) }, 'a'), /changed/);
  await assert.rejects(fetchRegisterHistory({ post: async () => ({ total: 2, items: [] }) }, 'a'), /incomplete/);
  await assert.rejects(fetchRegisterHistory({ post: async () => ({ total: 10001, items: [] }) }, 'a'), /10,000/);
  assert.equal(await fetchRegisterHistory(api, 'a', () => true), null);
});
test('workbook is a genuine two-sheet XLSX ZIP and uses literal text for formula-like values', async () => {
  const workbook = registerWorkbook(registerSheets(args)), bytes = new Uint8Array(await workbook.arrayBuffer());
  assert.equal(workbook.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.deepEqual([...bytes.slice(0, 4)], [80, 75, 3, 4]);
  const contents = new TextDecoder().decode(bytes);
  assert.match(contents, /name="Box contents"/); assert.match(contents, /name="Replacement register"/);
  assert.match(contents, /t="inlineStr"><is><t xml:space="preserve">=SUM\(A1:A5\)/); assert.doesNotMatch(contents, /<f>/);
});
