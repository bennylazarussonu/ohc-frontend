import { useDraftWording } from './wording-context.jsx';
import { useId, useMemo, useRef, useState } from 'react';
import Decimal from 'decimal.js';
import { Building2, Check, FileText, Package, Send, Truck } from 'lucide-react';
import { FormDialog } from './components/ui/form-dialog.jsx';
import { Button, SelectField, StatusBadge, TextField, Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from './components/ui/ohc';
import { Field, Notice, dateTime } from './components.jsx';
import { money, packageTypes, quotationPayload, quotationSeed, quoteAmount } from './pharmacy-quotation-model.js';

export function QuoteDialog({ api, indent, onClose, onSaved }) {
  const text = useDraftWording();
  const formId = useId();
  const [seed] = useState(() => quotationSeed(indent));
  const [rows, setRows] = useState(seed.rows);
  const [delivery, setDelivery] = useState(seed.prior?.delivery_charge || '0');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState('');
  const dirty = useRef(false);
  const submitting = useRef(false);
  const amounts = useMemo(() => rows.map(quoteAmount), [rows]);
  const totals = amounts.reduce((sum, line) => ({ base: sum.base.plus(line.base), discount: sum.discount.plus(line.discountValue), taxable: sum.taxable.plus(line.taxableValue), gst: sum.gst.plus(line.gstValue), total: sum.total.plus(line.total) }), { base: new Decimal(0), discount: new Decimal(0), taxable: new Decimal(0), gst: new Decimal(0), total: new Decimal(0) });
  const total = totals.total.plus(delivery || 0);
  const [nextWeek] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const update = (index, changes) => { dirty.current = true; setRows(values => values.map((row, position) => index === position ? { ...row, ...changes } : row)); };
  const submit = async event => {
    event.preventDefault();
    if (submitting.current || saved) return;
    const data = new FormData(event.currentTarget);
    if (rows.some(row => Number(row.count) > 0 && row.tax === '')) { setError('Enter GST for each offered item, including 0 where applicable.'); return; }
    const invalid = rows.findIndex((row, index) => amounts[index].quantity > indent.items[index].quantity || amounts[index].discountValue.gt(amounts[index].base) || amounts[index].discountValue.minus(amounts[index].base.times(amounts[index].discountPercent).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)).abs().gt('0.01'));
    if (invalid >= 0) { setError(`Check ${indent.items[invalid].name}: quantity must not exceed the request, and discount must fit the line value. Use a percentage if the exact rupee value cannot be represented to two decimal places.`); return; }
    submitting.current = true; setBusy(true); setError('');
    try {
      const payload = quotationPayload(indent, rows, { valid_until: data.get('valid_until'), delivery_days: Number(data.get('delivery_days')), delivery_charge: delivery || '0', minimum_goods_value: data.get('minimum_goods_value') || '0', cover_letter: data.get('cover_letter') || '' });
      setSaved(await api.post(`/pharmacy/indents/${indent.id}/quote`, payload));
    } catch (failure) { setError(failure.message); } finally { submitting.current = false; setBusy(false); }
  };

  return <FormDialog className="quotation-workspace-dialog" title={seed.current ? 'Update quotation' : 'Prepare quotation'} description={`${indent.code} · ${indent.buyer_name} · Revision ${indent.request_revision || 1}`} busy={busy} finished={!!saved} beforeClose={() => !dirty.current || window.confirm('Discard changes to this quotation?')} onClose={saved ? () => onSaved(saved) : onClose} footer={close => <div className="quote-footer">
    <section className="quote-calculation" aria-label="Quotation calculation" aria-live="polite">{[['Item value', totals.base], ['Line discounts', totals.discount.negated()], ['Taxable value', totals.taxable], ['GST', totals.gst], ['Delivery', delivery], ['Final quotation total', total]].map(([label, value]) => <div key={label} className={label === 'Final quotation total' ? 'quote-final-total' : ''}><span>{label}</span><strong>{money(value)}</strong></div>)}</section>
    <Notice>{error}</Notice><div className="quote-footer-actions"><span><Check size={15} aria-hidden="true" />{rows.filter(row => Number(row.count) > 0).length} of {rows.length} items offered · discount before GST</span><div><Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button><Button permission="quotations:write" type="submit" form={formId} busy={busy} disabled={!!saved}><Send size={16} aria-hidden="true" />{busy ? 'Submitting…' : 'Submit quotation'}</Button></div></div>
  </div>}>
    <form id={formId} onSubmit={submit} onChange={() => { dirty.current = true; }}><fieldset className="form-dialog-fields" disabled={busy || !!saved}>
      <section className="quote-request-context" aria-label="OHC request details"><Building2 size={20} aria-hidden="true" /><div><span>OHC organisation</span><strong>{indent.buyer_name}</strong><span>{indent.buyer_site || 'Site not recorded'}</span></div><div className="quote-request-meta"><StatusBadge tone={indent.request_revision > 1 ? 'warning' : 'neutral'}>Revision {indent.request_revision || 1}</StatusBadge><span>{indent.sent_by?.name || indent.created_by?.name || 'Requester not recorded'}</span><time>{indent.sent_at || indent.created_at ? dateTime(indent.sent_at || indent.created_at) : 'Date not recorded'}</time></div></section>
      {seed.reused && <p className="quote-revision-note"><FileText size={16} aria-hidden="true" />Your previous brands, packages and rates are filled in. Quantities use the revised request. Review before submitting.</p>}
      {indent.notes && <details className="quote-instructions" open><summary>OHC instructions</summary><p>{indent.notes}</p></details>}
      <div className="quote-items-heading"><h3><Package size={17} aria-hidden="true" />{indent.items.length} requested items</h3><p>Enter the selling package and its rate. Set quantity to 0 for items you cannot supply.</p></div>
      <Table className="quotation-entry-table" containerClassName="quotation-entry-container" scrollLabel="Quotation items"><TableCaption className="sr-only">Quotation items and prices</TableCaption><colgroup>{['item', 'brand', 'package', 'rate', 'discount', 'gst', 'amount'].map(name => <col key={name} className={`quote-col-${name}`} />)}</colgroup><TableHeader><TableRow>{['Item', 'Brand offered', 'Package / quantity', 'Rate / pack', 'Discount', 'GST %', 'Amount'].map(label => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader><TableBody>{indent.items.map((item, index) => {
        const row = rows[index], amount = amounts[index], unavailable = !Number(row.count), partial = amount.quantity < item.quantity, usesMeasure = ['bottle', 'tube'].includes(row.type);
        return <TableRow key={item.id} className={unavailable ? 'quote-row-unavailable' : ''}>
          <TableCell className="quote-item-cell"><strong>{item.name}</strong><span>Requested {item.quantity} {item.unit}{item.brand ? ` · preferred ${item.brand}` : ''}</span>{row.source && <small className="quote-quantity-change">Previous offer · {row.source.indent_code} · {dateTime(row.source.quoted_at)}. Review availability and prices.</small>}{row.priorQuantity !== null && row.priorQuantity !== item.quantity && <small className="quote-quantity-change">Previous {row.priorQuantity} → Requested {item.quantity} {item.unit}</small>}</TableCell>
          <TableCell className="quote-brand-cell"><TextField label={`Brand offered for ${item.name}`} maxLength={200} placeholder="Brand name" disabled={unavailable} data-autofocus={index === 0 ? true : undefined} value={row.brand} onChange={event => update(index, { brand: event.target.value })} /></TableCell>
          <TableCell className="quote-package-cell"><div className="quote-package-controls"><TextField label={`Package quantity for ${item.name}`} type="number" min="0" max={Math.floor(item.quantity / Number(row.size || 1))} step="1" required value={row.count} onChange={event => update(index, { count: event.target.value, countEdited: true })} /><SelectField label={`Package type for ${item.name}`} value={row.type} onChange={event => update(index, { type: event.target.value })}>{[...new Set([...packageTypes, row.type])].map(type => <option key={type} value={type}>{type}</option>)}</SelectField><span aria-hidden="true">×</span><TextField label={`Units in each package for ${item.name}`} type="number" min="1" max="100000" step="1" required value={row.size} onChange={event => update(index, { size: event.target.value, ...(!row.countEdited && Number(event.target.value) > 0 ? { count: Math.floor(item.quantity / Number(event.target.value)) } : {}) })} /><span className="quote-base-unit">{item.unit}</span></div>
            {usesMeasure && <div className="quote-measure"><TextField label={`Measure value for ${item.name}`} type="number" min="0.001" max="1000000" step="0.001" placeholder="Size (optional)" value={row.measure} disabled={unavailable} onChange={event => update(index, { measure: event.target.value })} /><SelectField label={`Measure unit for ${item.name}`} value={row.measureUnit} disabled={unavailable} onChange={event => update(index, { measureUnit: event.target.value })}>{['ml', 'g', 'mg', 'l'].map(unit => <option key={unit}>{unit}</option>)}</SelectField></div>}
            <small className={`quote-supply-note${partial ? ' quote-supply-partial' : ''}`}>{unavailable ? 'Not supplied' : `${amount.quantity} ${item.unit} supplied${partial ? ` · ${item.quantity - amount.quantity} not supplied` : ' · full quantity'}`}</small></TableCell>
          <TableCell className="quote-rate-cell"><TextField label={`Rate per package for ${item.name}`} type="number" min="0" max="1000000000" step="0.0001" required={!unavailable} disabled={unavailable} value={row.rate} onChange={event => update(index, { rate: event.target.value })} /></TableCell>
          <TableCell className="quote-discount-cell"><div className="quote-discount-controls"><SelectField label={`Discount type for ${item.name}`} value={row.mode} disabled={unavailable} onChange={event => update(index, { mode: event.target.value, discount: (event.target.value === 'value' ? amount.discountValue : amount.discountPercent).toDecimalPlaces(2).toString() })}><option value="percent">%</option><option value="value">₹</option></SelectField><TextField label={`Discount for ${item.name}`} type="number" min="0" max={row.mode === 'percent' ? '100' : amount.base.toFixed(2)} step="0.01" value={row.discount} disabled={unavailable} onChange={event => update(index, { discount: event.target.value })} /></div><small>{money(amount.discountValue)} · {amount.discountPercent.toFixed(2).replace(/\.00$/, '')}%</small></TableCell>
          <TableCell className="quote-gst-cell"><TextField label={`GST percent for ${item.name}`} type="number" min="0" max="100" step="0.01" required={!unavailable} value={row.tax} disabled={unavailable} onChange={event => update(index, { tax: event.target.value })} /></TableCell>
          <TableCell className="quote-amount-cell"><span className="quote-mobile-label">Amount</span><strong>{money(amount.total)}</strong></TableCell>
        </TableRow>;
      })}</TableBody></Table>
      <section className="quote-terms"><h3><Truck size={17} aria-hidden="true" />Delivery and validity</h3><div><TextField label="Delivery in days" name="delivery_days" type="number" min="0" max="365" step="1" required defaultValue={seed.prior?.delivery_days ?? 2} /><TextField label="Quotation valid until" name="valid_until" type="date" required defaultValue={seed.current?.valid_until || nextWeek} /><TextField label="Delivery charge (tax included)" name="delivery_charge" type="number" min="0" max="1000000000" step="0.01" required value={delivery} onChange={event => setDelivery(event.target.value)} /></div></section>
      <details className="quote-letter" open={undefined}><summary><FileText size={17} aria-hidden="true" />Cover letter <span>Standard message included · edit if needed</span></summary><Field label="Message to OHC" name="cover_letter" multiline maxLength={2000} defaultValue={seed.prior?.cover_letter ?? text('pharmacy.cover_letter')} /></details>
      <details className="pharmacy-extra"><summary>Minimum order requirement</summary><TextField label="Minimum goods value before tax" name="minimum_goods_value" type="number" min="0" step="0.01" defaultValue={seed.prior?.minimum_goods_value || '0'} /></details>
    </fieldset></form>
  </FormDialog>;
}
