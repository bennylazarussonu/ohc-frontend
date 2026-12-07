import Decimal from 'decimal.js';

export const invoiceBlankLine = (item = {}) => ({ key: crypto.randomUUID(), item_id: item.id || '', quantity: '', quantity_basis: 'unit', unit_price: '', price_basis: 'unit', discount_percent: '', tax_percent: '', brand:'', manufacturer_batch: '', expiry_date: '', mrp: '', pack_size: String(item.pack_size || 1) });
export const invoiceManualLines = order => order.lines.map(item => ({ ...invoiceBlankLine(item), quantity: String(item.quantity), unit_price: String(item.unit_price), discount_percent: String(item.discount_percent || '0'), tax_percent: String(item.tax_percent || '0'),brand:item.brand || '' }));
export function invoiceUseOrderDetails(lines,order) {
  const defaults=invoiceManualLines(order);
  if(!lines.length)return defaults;
  return [...lines.map(row=>{const item=defaults.find(x=>x.item_id===row.item_id);return item?{...item,...row,quantity:row.quantity || item.quantity,unit_price:item.unit_price,price_basis:'unit',discount_percent:item.discount_percent,tax_percent:item.tax_percent,brand:item.brand || row.brand || ''}:row;}),...defaults.filter(item=>!lines.some(row=>row.item_id===item.item_id))];
}
const decimal = value => { const clean = String(value ?? '').replace(/(?:₹|Rs\.?|INR)|,/gi, '').trim(); return /^\d+(?:\.\d+)?%?$/.test(clean) ? clean.replace('%', '') : ''; };
const norm = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const wordsOf = value => norm(value).split(' ').filter(Boolean);

export function invoiceOCRLines(blocks,width) {
  const words=(blocks || []).flatMap(block=>(block.paragraphs || []).flatMap(paragraph=>(paragraph.lines || []).flatMap(line=>line.words || []))).filter(word=>word.bbox && word.text?.trim()).sort((a,b)=>(a.bbox.y0+a.bbox.y1)-(b.bbox.y0+b.bbox.y1));
  const groups=[];
  for(const word of words){const y=(word.bbox.y0+word.bbox.y1)/2,height=word.bbox.y1-word.bbox.y0;let group=groups.find(row=>Math.abs(row.y-y)<=Math.max(4,height*.5));if(!group){group={y,words:[]};groups.push(group);}group.words.push(word);}
  return groups.sort((a,b)=>a.y-b.y).map(group=>{const sorted=group.words.sort((a,b)=>a.bbox.x0-b.bbox.x0);return {text:sorted.map((w,i)=>(i&&w.bbox.x0-sorted[i-1].bbox.x1>Math.max(8,(w.bbox.y1-w.bbox.y0)*.8)?'  ':i?' ':'')+w.text.trim()).join(''),words:sorted.map(word=>({text:word.text.trim(),x:word.bbox.x0/width*1000}))};});
}

export function invoiceDate(value, allowMonth = false) {
  const text = String(value || '').trim(); let year, month, day;
  let m = text.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) [, year, month, day] = m;
  else if ((m = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/))) [, day, month, year] = m;
  else if ((m = text.match(/\b(\d{1,2})[- ]([A-Za-z]{3,9})[- ](\d{4})\b/))) { [, day, , year] = m; month = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[2].slice(0,3).toLowerCase()) + 1; }
  else if (allowMonth && (m = text.match(/^(\d{1,2})[/-](\d{4})$/))) { [, month, year] = m; day = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate(); }
  else return '';
  const d = new Date(Date.UTC(Number(year), Number(month)-1, Number(day)));
  return d.getUTCFullYear() === Number(year) && d.getUTCMonth()+1 === Number(month) && d.getUTCDate() === Number(day) ? d.toISOString().slice(0,10) : '';
}

function matchItem(name, order) {
  const tokens = wordsOf(name), digits = tokens.filter(t => /\d/.test(t));
  const scores = order.lines.map(item => {
    const names = [item.name, item.brand].filter(Boolean); let score = 0;
    for (const label of names) {
      const candidate = wordsOf(label), requiredDigits = candidate.filter(t => /\d/.test(t));
      if (digits.length && requiredDigits.some(n => !digits.includes(n))) continue;
      const shared = candidate.filter(t => tokens.includes(t)).length;
      score = Math.max(score, norm(name) === norm(label) ? 1 : shared / Math.max(candidate.length, tokens.length));
    }
    return { id: item.id, score };
  }).sort((a,b) => b.score-a.score);
  return scores[0]?.score >= .65 && (!scores[1] || scores[0].score-scores[1].score >= .15) ? scores[0].id : '';
}

const columnKey = label => {
  const s = norm(label);
  if (/^(?:s no|sno|sr|sr no|no)$/.test(s)) return 'serial';
  if (/batch|lot|^b no$/.test(s)) return 'manufacturer_batch';
  if (/^brand$/.test(s)) return 'brand';
  if (/expiry|exp date|^exp$/.test(s)) return 'expiry_date';
  if (/^mrp$|m r p/.test(s)) return 'mrp';
  if (/discount|^disc\b/.test(s)) return 'discount_percent';
  if (/^gst\b|^tax\b/.test(s) && !/amount|total/.test(s)) return 'tax_percent';
  if (/qty|quantity/.test(s)) return 'quantity';
  if (/rate|unit price|^price$/.test(s)) return 'unit_price';
  if (/pack|packing|units per/.test(s)) return 'pack_size';
  if (/description|medicine|product|particular|item/.test(s)) return 'name';
  if (/amount|value|total/.test(s)) return 'amount';
  return null;
};
const parts = text => text.split(/\t|\s*\|\s*|\s{2,}/).map(x=>x.trim()).filter(Boolean);
function columnsFor(line) {
  const positioned=(line.words || []).map(word => ({key:columnKey(word.text),label:word.text,x:word.x})).filter(c=>c.key);
  if(positioned.some(c=>c.key==='name') && positioned.some(c=>c.key==='quantity') && positioned.some(c=>c.key==='unit_price'))return {columns:positioned.sort((a,b)=>a.x-b.x),cells:false};
  const cells = parts(line.text);
  let columns = cells.map((label,index) => ({ key:columnKey(label), label, index })).filter(c=>c.key);
  if (columns.some(c=>c.key==='name') && columns.some(c=>c.key==='quantity') && columns.some(c=>c.key==='unit_price') && cells.length>=3) return { columns, cells:true };
  return null;
}
function tableCells(line, header) {
  if (header.cells) { const cells=parts(line.text); if(cells.length>=3) return Object.fromEntries(header.columns.map(c=>[c.key,cells[c.index] || ''])); }
  if (!line.words?.length || header.cells) return null;
  const result={};
  for (const word of line.words) {
    let target=header.columns[0];
    for(let i=1;i<header.columns.length;i++) if(word.x >= (header.columns[i-1].x+header.columns[i].x)/2) target=header.columns[i];
    result[target.key]=(result[target.key] ? result[target.key]+' ' : '')+word.text;
  }
  return result;
}
function rowFrom(cells, order, header = null) {
  if (!cells?.name || !/[a-z]{3}/i.test(cells.name) || /^(?:sub\s*total|grand\s*total|invoice\s*total|total|cgst|sgst|igst|delivery|freight|round|amount payable)\b/i.test(cells.name)) return null;
  const quantity=decimal(cells.quantity);
  if(!quantity || !Number.isInteger(Number(quantity)) || Number(quantity)<1) return null;
  const item_id=matchItem(cells.name,order),item=order.lines.find(x=>x.id===item_id);
  const pack = String(cells.pack_size || '').match(/(?:\d+\s*[xX*]\s*)?(\d+)/)?.[1];
  const expiry=String(cells.expiry_date || '').trim();
  return {...invoiceBlankLine(item),item_id,read_name:cells.name,quantity,unit_price:decimal(cells.unit_price),discount_percent:decimal(cells.discount_percent),tax_percent:decimal(cells.tax_percent),brand:cells.brand || (item?.brand && wordsOf(item.brand).every(t=>wordsOf(cells.name).includes(t)) ? item.brand : ''),manufacturer_batch:cells.manufacturer_batch || '',expiry_date:invoiceDate(expiry,true),mrp:decimal(cells.mrp),pack_size:pack || String(item?.pack_size || 1),
    quantity_basis:header?.columns.find(c=>c.key==='quantity')?.label.toLowerCase().includes('pack')?'pack':'unit',price_basis:header?.columns.find(c=>c.key==='unit_price')?.label.toLowerCase().includes('pack')?'pack':'unit',
    note:/^\d{1,2}[/-]\d{4}$/.test(expiry)?'Expiry shows month/year; confirm the last-day date against the pack.':''};
}

export function parseInvoicePages(pages, order) {
  const all=pages.flatMap(p=>p.lines),text=all.map(l=>l.text).join('\n');
  const header={invoice_number:'',invoice_date:'',total:'',gst_total:'',order_reference:'',delivery_charge:''};
  const labelled=(pattern)=>{for(const line of all){const found=line.text.match(pattern);if(found)return found[1].trim();}return '';};
  header.invoice_number=labelled(/\b(?:invoice|bill)\s*(?:no\.?|number|#)\s*[:#-]?\s*([A-Z0-9][A-Z0-9/_.-]*)/i);
  header.invoice_date=invoiceDate(labelled(/\b(?:invoice\s*date|bill\s*date|date)\s*[:#-]?\s*(\d{1,4}[-/. ](?:\d{1,2}|[A-Z]{3,9})[-/. ]\d{2,4})/i));
  header.order_reference=labelled(/\b(?:purchase\s*order|p\.?o\.?)\s*(?:no\.?|number|#|ref(?:erence)?)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/_.-]*)/i);
  header.total=decimal(labelled(/\b(?:grand\s*total|invoice\s*total|net\s*payable|amount\s*payable|total\s*amount)\s*[:=]?\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)\b/i));
  header.gst_total=decimal(labelled(/\b(?:GST\s*total|total\s*GST|total\s*tax|tax\s*amount)\s*[:=]?\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)\b/i));
  if(!header.gst_total){const amounts=['CGST','SGST','IGST'].map(label=>decimal(labelled(new RegExp('\\b'+label+'\\s*(?:amount)?\\s*[:=]\\s*(?:INR|Rs\\.?|₹)?\\s*([\\d,]+(?:\\.\\d{1,2})?)\\b','i')))).filter(Boolean);if(amounts.length)header.gst_total=amounts.reduce((sum,n)=>sum.plus(n),new Decimal(0)).toFixed(2);}
  header.delivery_charge=decimal(labelled(/\b(?:delivery|freight|shipping)\s*(?:charge[s]?)?\s*[:=]?\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)\b/i));
  const lines=[];
  for(const page of pages){let columns=null;for(const line of page.lines){const found=columnsFor(line);if(found){columns=found;continue;}if(columns){const row=rowFrom(tableCells(line,columns),order,columns);if(row)lines.push(row);}}}
  if(!lines.length){for(const line of all){if(!/\b(?:qty|quantity)\s*[:=]/i.test(line.text))continue;const s=line.text;const grab=(label)=>s.match(new RegExp('\\b(?:'+label+')\\s*[:=]\\s*([^|;]+?)(?=\\s+(?:Qty|Quantity|Rate|Price|Disc|Discount|GST|Tax|Batch|Lot|Exp|Expiry|MRP|Pack)\\s*[:=]|[|;]|$)','i'))?.[1]?.trim() || '';const row=rowFrom({name:s.split(/\b(?:qty|quantity)\s*[:=]/i)[0].trim(),quantity:grab('Qty|Quantity'),unit_price:grab('Rate|Price'),discount_percent:grab('Disc|Discount'),tax_percent:grab('GST|Tax'),manufacturer_batch:grab('Batch|Lot'),expiry_date:grab('Exp|Expiry'),mrp:grab('MRP'),pack_size:grab('Pack')},order);if(row)lines.push(row);}}
  return {header,lines,notes:[...(!text.trim()?['No text could be read. Enter the document details manually.']:[]),...(!lines.length?['Item rows were not read. Check the original invoice, then enter or use the approved item details.']:[]),...(lines.some(l=>!l.item_id)?['Some item names need matching to the approved order.']:[])]};
}

export function invoiceReviewIssues(draft, order, invoice) {
  if(!draft)return ['Review the invoice details before verifying.'];
  const h=draft.header,issues=[];
  if(!h.invoice_number?.trim() || !h.invoice_date || !h.total)issues.push('Enter the invoice number, date and total read from the document.');
  if(invoice && h.invoice_number?.trim().toUpperCase()!==invoice.invoice_number?.trim().toUpperCase())issues.push('Invoice number differs from the uploaded details.');
  if(invoice && h.invoice_date!==invoice.invoice_date)issues.push('Invoice date differs from the uploaded details.');
  if(h.total && (!new Decimal(h.total).eq(order.total) || invoice && !new Decimal(h.total).eq(invoice.total)))issues.push('Document total differs from the approved order or uploaded details.');
  const expectedGst=invoice?.gst_total ?? (new Decimal(order.delivery_charge || 0).isZero()?order.tax:null);
  if(h.gst_total!=='' && h.gst_total!=null && (new Decimal(h.gst_total).gt(h.total || 0) || expectedGst!=null && !new Decimal(h.gst_total).eq(expectedGst)))issues.push('GST total differs from the recorded invoice or goods tax.');
  if(h.delivery_charge!=='' && h.delivery_charge!=null && !new Decimal(h.delivery_charge).eq(order.delivery_charge))issues.push('Delivery charge differs from the approved order.');
  if(h.order_reference?.trim() && h.order_reference.trim().toLowerCase()!==order.code.toLowerCase())issues.push('Purchase order reference differs.');
  const quantities={};
  for(const row of draft.lines){const item=order.lines.find(x=>x.id===row.item_id);if(!item){issues.push('Match every invoice row to an approved item, or remove a row that is not an item.');continue;}
    if(item.brand?.trim() && (row.brand || '').trim().toLowerCase()!==item.brand.trim().toLowerCase())issues.push(`${item.name}: check the invoice brand against the approved order.`);
    if(!row.quantity || !Number.isInteger(Number(row.quantity)) || !row.pack_size || !Number.isInteger(Number(row.pack_size)) || Number(row.pack_size)<1 || row.unit_price==='' || row.discount_percent==='' || row.tax_percent===''){issues.push(`${item.name}: complete quantity, rate, discount, GST and pack size.`);continue;}
    quantities[item.id]=(quantities[item.id]||0)+Number(row.quantity)*(row.quantity_basis==='pack'?Number(row.pack_size):1);
    const rate=new Decimal(row.unit_price).div(row.price_basis==='pack'?row.pack_size:1).toDecimalPlaces(4);
    if(!rate.eq(item.unit_price) || !new Decimal(row.discount_percent).eq(item.discount_percent || 0) || !new Decimal(row.tax_percent).eq(item.tax_percent))issues.push(`${item.name}: rate, discount or GST differs from the approved order.`);
  }
  if(!draft.lines.length || order.lines.some(item=>quantities[item.id]!==item.quantity))issues.push('Invoice quantities must cover the approved order. Receive physical deliveries in parts afterward.');
  return [...new Set(issues)];
}

export function invoiceReviewPayload(draft, invoice) {
  const h=draft.header;
  return {version:invoice.version,content_sha256:invoice.content_sha256,source:draft.source || 'manual',invoice_number:h.invoice_number.trim(),invoice_date:h.invoice_date,total:h.total,gst_total:h.gst_total || null,order_reference:h.order_reference || '',delivery_charge:h.delivery_charge || null,
    lines:draft.lines.map(row=>({item_id:row.item_id,quantity:Number(row.quantity),quantity_basis:row.quantity_basis,unit_price:row.unit_price,price_basis:row.price_basis,discount_percent:row.discount_percent,tax_percent:row.tax_percent,brand:row.brand || '',manufacturer_batch:row.manufacturer_batch || '',expiry_date:row.expiry_date || null,mrp:row.mrp || null,pack_size:Number(row.pack_size)}))};
}
