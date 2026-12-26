export const INDIAN_STATE_CODES: readonly string[] = [
  'IN-AN',
  'IN-AP',
  'IN-AR',
  'IN-AS',
  'IN-BR',
  'IN-CH',
  'IN-CG',
  'IN-DH',
  'IN-DL',
  'IN-GA',
  'IN-GJ',
  'IN-HR',
  'IN-HP',
  'IN-JK',
  'IN-JH',
  'IN-KA',
  'IN-KL',
  'IN-LA',
  'IN-LD',
  'IN-MP',
  'IN-MH',
  'IN-MN',
  'IN-ML',
  'IN-MZ',
  'IN-NL',
  'IN-OD',
  'IN-PY',
  'IN-PB',
  'IN-RJ',
  'IN-SK',
  'IN-TN',
  'IN-TG',
  'IN-TR',
  'IN-UP',
  'IN-UK',
  'IN-WB',
];

const VALID_STATE_CODES = new Set(INDIAN_STATE_CODES);

export function isValidIndianStateCode(code: string): boolean {
  return VALID_STATE_CODES.has(code);
}
