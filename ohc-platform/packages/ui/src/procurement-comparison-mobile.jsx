import Decimal from 'decimal.js';

const money = (value, digits = 2) => {
  if (value == null) return '—';
  const [whole, fraction] = new Decimal(String(value)).toFixed(digits).split('.');
  return `₹${BigInt(whole).toLocaleString('en-IN')}.${fraction}`;
};
const rankLabel = rank => rank ? `L${rank}` : 'Not ranked';

export function MobileComparison({ rows = [], totals = [] }) {
  const suppliers = totals.length ? totals : [...new Map(rows.flatMap(row => (row.offers || []).map(offer => [offer.supplier_id, { supplier_id: offer.supplier_id, supplier_name: offer.supplier_name }]))).values()];
  return <section className="comparison-mobile" aria-label="Supplier comparison">
    <h3>Supplier totals</h3>
    <p className="comparison-mobile-note">Overall ranks compare the full request, including GST and delivery. Partial or ineligible offers are not ranked. Equal totals share a rank.</p>
    <div className="comparison-supplier-list">{suppliers.map(supplier => <article className="comparison-supplier-card" key={supplier.supplier_id}>
      <div className="comparison-card-heading"><h4>{supplier.supplier_name}</h4><span className={`comparison-rank${supplier.rank === 1 ? ' comparison-rank-first' : ''}`}>Overall {rankLabel(supplier.rank)}</span></div>
      <dl className="comparison-price-list"><div className="comparison-total"><dt>{supplier.total == null ? 'Complete request total' : 'Total · GST & delivery included'}</dt><dd>{money(supplier.total)}</dd></div>
        {supplier.total == null && supplier.quoted_total != null && <div><dt>Quoted items only</dt><dd>{money(supplier.quoted_total)}</dd></div>}
        <div><dt>Goods after discount</dt><dd>{money(supplier.net)}</dd></div><div><dt>GST</dt><dd>{money(supplier.tax)}</dd></div><div><dt>Delivery</dt><dd>{money(supplier.delivery_charge)}</dd></div>
      </dl>
      <p className="comparison-offer-status">{supplier.status || 'Total not recorded'}</p>
      <details><summary>Delivery terms</summary><dl className="comparison-price-list"><div><dt>Delivery time</dt><dd>{supplier.delivery_days == null ? '—' : `${supplier.delivery_days} days`}</dd></div><div><dt>Valid until</dt><dd>{supplier.valid_until || '—'}</dd></div><div><dt>Minimum goods value</dt><dd>{money(supplier.minimum_goods_value)}</dd></div></dl></details>
    </article>)}</div>
    <h3>Item prices</h3>
    {rows.map((row, index) => <section className="comparison-item-card" key={row.item_id} aria-label={`${row.name} prices`}>
      <header><h4>{index + 1}. {row.name}</h4><p>Required: <strong>{row.quantity} {row.unit}</strong>{row.brand ? ` · Requested brand: ${row.brand}` : ''}</p></header>
      {suppliers.map(supplier => {
        const offer = (row.offers || []).find(item => item.supplier_id === supplier.supplier_id);
        return <article className="comparison-item-offer" key={supplier.supplier_id}>
          <div className="comparison-card-heading"><h5>{supplier.supplier_name}</h5>{offer?.eligible && offer.rank && <span className="comparison-rank">Item L{offer.rank}</span>}</div>
          <dl className="comparison-price-list"><div><dt>Rate per unit · incl. GST</dt><dd>{offer?.eligible ? money(offer.comparable_rate, 4) : '—'}</dd></div><div><dt>Value for required quantity</dt><dd>{offer?.eligible ? money(offer.value_for_requirement) : '—'}</dd></div></dl>
          <p className="comparison-offer-status">{offer ? `${offer.availability || 'Offered'} · ${offer.quantity ?? '—'} ${row.unit} offered` : 'No quotation'}</p>
          {offer && <details><summary>Brand, pack & terms</summary><dl className="comparison-price-list"><div><dt>Brand</dt><dd>{offer.brand || 'Not specified'}</dd></div><div><dt>Pack</dt><dd>{offer.pack_size ?? '—'} {row.unit} / {offer.pack_type || '—'}{offer.measure_value ? ` · ${offer.measure_value} ${offer.measure_unit}` : ''}</dd></div><div><dt>Discount</dt><dd>{offer.discount_percent == null ? '—' : `${offer.discount_percent}%`}</dd></div><div><dt>GST</dt><dd>{offer.tax_percent == null ? '—' : `${offer.tax_percent}%`}</dd></div><div><dt>Delivery</dt><dd>{money(offer.delivery_charge)}{offer.delivery_days != null ? ` · ${offer.delivery_days} days` : ''}</dd></div><div><dt>Valid until</dt><dd>{offer.valid_until || '—'}</dd></div><div><dt>Minimum goods value</dt><dd>{money(offer.minimum_goods_value)}</dd></div></dl></details>}
        </article>;
      })}
    </section>)}
    {!suppliers.length && <p>No quotations available.</p>}
  </section>;
}
