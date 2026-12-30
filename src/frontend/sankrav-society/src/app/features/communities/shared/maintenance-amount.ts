export const MAX_MAINTENANCE_AMOUNT = 99_999_999.99;

const PLAIN_AMOUNT = /^\d+(\.\d{1,2})?$/;
// Indian (1,00,000) and international (100,000) grouping. A decimal comma such as 12,50 is rejected, not read as 1250.
const GROUPED_AMOUNT = /^\d{1,3}(,\d{2,3})*,\d{3}(\.\d{1,2})?$/;

const WHOLE_RUPEES = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const RUPEES_AND_PAISE = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });

export type ParsedMaintenance =
  | { readonly amount: number | null; readonly errorKey: null }
  | { readonly amount: null; readonly errorKey: string };

export function formatMaintenance(amount: number): string {
  return (Number.isInteger(amount) ? WHOLE_RUPEES : RUPEES_AND_PAISE).format(amount);
}

export function parseMaintenance(raw: string): ParsedMaintenance {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { amount: null, errorKey: null };
  }
  // Only a truly blank field clears an amount. A lone rupee sign is an unfinished entry.
  const text = trimmed.replace(/^₹\s*/, '');
  if (!PLAIN_AMOUNT.test(text) && !GROUPED_AMOUNT.test(text)) {
    return { amount: null, errorKey: 'communities.validation.maintenanceInvalid' };
  }
  const amount = Number(text.replaceAll(',', ''));
  return amount > MAX_MAINTENANCE_AMOUNT
    ? { amount: null, errorKey: 'communities.validation.maintenanceTooLarge' }
    : { amount, errorKey: null };
}
