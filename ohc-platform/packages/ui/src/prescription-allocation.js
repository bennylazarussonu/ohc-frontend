// The API supplies compatible batches in expiry order; this is a read-only plan.
export function prescriptionAllocation(option, units) {
  let remaining = Number(units);
  if (!Number.isInteger(remaining) || remaining < 1) return [];
  const plan = [];
  for (const batch of option?.batch_details || []) {
    const quantity = Math.min(remaining, batch.available_units);
    if (quantity > 0) plan.push({ ...batch, quantity });
    remaining -= quantity;
    if (!remaining) break;
  }
  return plan;
}
