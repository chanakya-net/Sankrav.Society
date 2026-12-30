import { formatMaintenance, parseMaintenance } from './maintenance-amount';

it('formats rupees with Indian grouping and shows paise only when present', () => {
  expect(formatMaintenance(2500)).toBe('₹2,500');
  expect(formatMaintenance(100000.5)).toBe('₹1,00,000.50');
  expect(formatMaintenance(0)).toBe('₹0');
});

it.each([
  ['2500', 2500],
  [' ₹ 2,500.50 ', 2500.5],
  ['1,00,000', 100000],
  ['100,000', 100000],
  ['0', 0],
  ['99999999.99', 99999999.99],
])('reads %s as an amount', (raw, amount) => {
  expect(parseMaintenance(raw)).toEqual({ amount, errorKey: null });
});

it('treats blank as no amount and rejects malformed or oversized input', () => {
  expect(parseMaintenance('  ')).toEqual({ amount: null, errorKey: null });
  for (const raw of ['12,50', '-1', '1.005', '1e3', '12.', 'abc', '₹']) {
    expect(parseMaintenance(raw)).toEqual({ amount: null, errorKey: 'communities.validation.maintenanceInvalid' });
  }
  expect(parseMaintenance('100000000').errorKey).toBe('communities.validation.maintenanceTooLarge');
});
