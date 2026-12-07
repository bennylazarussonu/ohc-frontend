import Decimal from 'decimal.js';

// Match the saved quotation: round taxable value and GST on each line.
export function quotationLineAmounts(line) {
  const cents = value => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const base = new Decimal(String(line.unit_price || 0)).times(line.quantity || 0);
  const discountPercent = new Decimal(String(line.discount_percent || 0));
  const discountValue = line.discount_value == null ? cents(base.times(discountPercent).div(100)) : new Decimal(String(line.discount_value));
  const taxableValue = cents(base.times(new Decimal(1).minus(discountPercent.div(100))));
  const gstValue = cents(taxableValue.times(line.tax_percent || 0).div(100));
  return { base, discountPercent, discountValue, taxableValue, gstValue, total: taxableValue.plus(gstValue) };
}
