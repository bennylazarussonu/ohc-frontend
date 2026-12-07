export function receiptDraftRows(order, progress) {
  const invoice=order.supplier_invoice,reviewed=invoice?.receipt_review?.lines || [],receipts=(invoice?.receipts || []).flatMap(r=>r.items);
  const used={},unmatched={};
  for(const item of receipts){const matches=reviewed.filter(row=>item.review_line_id?row.id===item.review_line_id:row.item_id===item.item_id&&(row.manufacturer_batch || '').trim().toLowerCase()===(item.manufacturer_batch || '').trim().toLowerCase()&&(row.expiry_date || '')===(item.expiry_date || ''));if(matches.length===1)used[matches[0].id]=(used[matches[0].id]||0)+item.quantity;else unmatched[item.item_id]=true;}
  return progress.filter(x=>x.pending_quantity>0).flatMap(balance=>{
    const item=order.lines.find(x=>x.id===balance.item_id),sources=reviewed.filter(x=>x.item_id===item.id);let available=balance.pending_quantity;
    if(!sources.length || unmatched[item.id])return [{key:item.id,item,quantity:available,manufacturer_batch:'',expiry_date:'',mrp:'',pack_size:item.pack_size || 1,...(unmatched[item.id]?{note:'Earlier receipt batches need checking. Enter the actual batch details for this delivery.'}:{})}];
    return sources.flatMap(source=>{
      const quantity=Math.min(available,Math.max(0,source.quantity-(used[source.id]||0)));available-=quantity;
      return quantity>0?[{...source,key:source.id,review_line_id:source.id,item,quantity}]:[];
    });
  });
}
