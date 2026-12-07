// Orders in supplier responses are already scoped to the signed-in pharmacy.
export function pharmacyAwardStatus(record) {
  if (record.status !== 'ordered') return 'pending';
  if (!Array.isArray(record.orders) && ['awarded', 'not_awarded'].includes(record.award_status)) return record.award_status;
  return (record.orders?.length ?? record.order_count ?? (record.workspace?.order ? 1 : 0)) > 0 ? 'awarded' : 'not_awarded';
}

export function pharmacyQuotationHref(href) {
  const url = new URL(href, location.href);
  url.searchParams.set('panel', 'quotation');
  url.searchParams.delete('task');
  url.searchParams.delete('order');
  return `?${url.searchParams}`;
}
