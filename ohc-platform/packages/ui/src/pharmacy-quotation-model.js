import Decimal from 'decimal.js';
import { quotationLineAmounts } from './quotation-calculation.js';

export const defaultQuoteCoverLetter = 'Thank you for your enquiry. We are pleased to submit our quotation for the requested items. Prices and applicable GST are shown line by line and remain subject to availability at the time of order confirmation. Please contact us if you need any clarification.';
export const packageTypes = ['tablet', 'capsule', 'strip', 'box', 'bottle', 'tube', 'sachet', 'vial', 'ampoule', 'packet', 'piece', 'pack'];
const defaultType = unit => ({ tablets: 'tablet', capsules: 'capsule', bottles: 'bottle', tubes: 'tube', vials: 'vial', ampoules: 'ampoule', sachets: 'sachet', pieces: 'piece' })[unit] || 'pack';
export const money = value => { const [whole, fraction] = new Decimal(value || 0).toFixed(2).split('.'); return `₹${BigInt(whole).toLocaleString('en-IN')}.${fraction}`; };

// Commercial detail/history is already scoped to this supplier by the API.
export function quotationSeed(indent) {
  const current = indent.quotes?.[0];
  const history = [...(indent.history || [])].sort((a, b) => b.request_revision - a.request_revision).find(revision => revision.quotes?.length);
  const prior = current || history?.quotes[0];
  const rows = indent.items.map(item => {
    const oldItem = current ? item : history?.items.find(old => old.id === item.id && old.name === item.name && old.unit === item.unit && (old.kind || 'medicine') === (item.kind || 'medicine'));
    const historicalLine = oldItem ? prior?.lines.find(old => old.item_id === item.id) : null;
    const previous = !current && !historicalLine ? indent.previous_offers?.find(offer => offer.item_id === item.id) : null;
    const line = historicalLine || previous?.line;
    const size = Number(line?.pack_size || 1);
    return { brand: line?.brand ?? item.brand ?? '', size, count: current && line ? line.package_quantity ?? Math.floor(line.quantity / size) : line?.not_applicable ? 0 : Math.floor(item.quantity / size), type: line?.pack_type || defaultType(item.unit), measure: line?.measure_value ?? '', measureUnit: line?.measure_unit || 'ml', rate: line ? new Decimal(line.unit_price || 0).times(size).toDecimalPlaces(4).toString() : '', mode: 'percent', discount: String(line?.discount_percent ?? '0'), tax: String(line?.tax_percent ?? ''), countEdited: !!current, priorQuantity: !current && oldItem ? oldItem.quantity : null, source: previous?.source || null };
  });
  return { current, prior, reused: !current && !!prior, rows };
}

export function quoteAmount(row) {
  const quantity = Number(row.count || 0) * Number(row.size || 1);
  const unitPrice = quantity ? new Decimal(row.rate || 0).div(row.size || 1).toFixed(4) : '0.0000';
  const base = new Decimal(unitPrice).times(quantity);
  const discountValue = quantity && row.mode === 'value' ? new Decimal(row.discount || 0) : null;
  const percent = !quantity ? new Decimal(0) : discountValue === null ? new Decimal(row.discount || 0) : base.isZero() ? new Decimal(0) : discountValue.times(100).div(base);
  return { quantity, unitPrice, ...quotationLineAmounts({ quantity, unit_price: unitPrice, discount_percent: percent.toFixed(2), discount_value: discountValue, tax_percent: quantity ? row.tax || 0 : 0 }) };
}

export function quotationPayload(indent, rows, terms) {
  return { version: indent.quotes?.[0]?.version || 0, request_revision: indent.request_revision || 1, ...terms, lines: rows.map((row, index) => {
    const amount = quoteAmount(row);
    return { item_id: indent.items[index].id, brand: row.brand || '', package_quantity: Number(row.count || 0), pack_type: row.type, pack_size: Number(row.size || 1), measure_value: row.measure === '' ? null : row.measure, measure_unit: row.measure ? row.measureUnit : '', quantity: amount.quantity, not_applicable: amount.quantity === 0, unit_price: amount.unitPrice, discount_percent: amount.discountPercent.toFixed(2), discount_value: amount.discountValue.toFixed(2), tax_percent: amount.quantity ? row.tax || '0' : '0' };
  }) };
}
