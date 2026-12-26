import { hasControlCharacters, validateCommunityName } from '../shared/community-name.validation';
import {
  normalizeAddress,
  normalizeContactEmail,
  normalizeContactPhone,
  normalizeCreateCommunityForm,
  validateAddress,
  validateContactEmail,
  validateContactPhone,
  validateCreateCommunityForm,
  validatePinCode,
  validateStateCode,
  type CreateCommunityFormValue,
} from './community-create.validation';
import { INDIAN_STATE_CODES, isValidIndianStateCode } from './indian-states';

const VALID_FORM: CreateCommunityFormValue = {
  name: '  Sri Sai Avenue  ',
  address: 'Plot 14, Madhapur\r\nHyderabad\r',
  stateCode: 'IN-TG',
  pinCode: ' 500081 ',
  contactPhone: ' 98765-43210 ',
  contactEmail: ' Office.Admin@SriSai.org ',
};

describe('Community registration validation', () => {
  it('validates all 36 Indian states and union territories with ISO IN-XX codes', () => {
    expect(INDIAN_STATE_CODES.length).toBe(36);
    expect(isValidIndianStateCode('IN-TG')).toBe(true);
    expect(isValidIndianStateCode('IN-AP')).toBe(true);
    expect(isValidIndianStateCode('IN-DL')).toBe(true);
    expect(isValidIndianStateCode('IN-LA')).toBe(true);
    expect(isValidIndianStateCode('IN-DH')).toBe(true);
    expect(isValidIndianStateCode('TG')).toBe(false);
    expect(isValidIndianStateCode('IN-ZZ')).toBe(false);
    expect(validateStateCode('')).toBe('communities.validation.stateRequired');
    expect(validateStateCode('IN-ZZ')).toBe('communities.validation.stateInvalid');
    expect(validateStateCode('IN-TG\u0007')).toBe('communities.validation.stateInvalid');
    expect(validateStateCode('IN-TG')).toBeNull();
  });

  it('validates community name boundaries and rejects control characters', () => {
    expect(validateCommunityName('   ')).toBe('communities.validation.nameRequired');
    expect(validateCommunityName('A'.repeat(120))).toBeNull();
    expect(validateCommunityName('A'.repeat(121))).toBe('communities.validation.nameTooLong');
    expect(validateCommunityName('Sri\tSai')).toBe('communities.validation.nameInvalidChars');
    expect(validateCommunityName('Sri\u0085Sai')).toBe('communities.validation.nameInvalidChars');
    expect(hasControlCharacters('Line 1\nLine 2', true)).toBe(false);
    expect(hasControlCharacters('Line 1\u0000Line 2', true)).toBe(true);
  });

  it('validates multiline address and normalizes line breaks', () => {
    expect(normalizeAddress('A\r\nB\rC  ')).toBe('A\nB\nC');
    expect(validateAddress('  ')).toBe('communities.validation.addressRequired');
    expect(validateAddress('A'.repeat(500))).toBeNull();
    expect(validateAddress('A'.repeat(501))).toBe('communities.validation.addressTooLong');
    expect(validateAddress('Street\u0008Road')).toBe('communities.validation.addressInvalidChars');
    expect(validateAddress('Line 1\r\nLine 2')).toBeNull();
  });

  it('validates Indian 6-digit PIN codes starting with 1 to 9', () => {
    expect(validatePinCode('')).toBe('communities.validation.pinRequired');
    expect(validatePinCode('012345')).toBe('communities.validation.pinInvalid');
    expect(validatePinCode('50003')).toBe('communities.validation.pinInvalid');
    expect(validatePinCode('5000321')).toBe('communities.validation.pinInvalid');
    expect(validatePinCode('500032\u0000')).toBe('communities.validation.pinInvalid');
    expect(validatePinCode('500032')).toBeNull();
  });

  it('normalizes domestic and +91 phone numbers removing spaces and hyphens', () => {
    expect(validateContactPhone('   ')).toBe('communities.validation.phoneRequired');
    expect(normalizeContactPhone('98765 43210')).toBe('+919876543210');
    expect(normalizeContactPhone('+91 98765-43210')).toBe('+919876543210');
    expect(normalizeContactPhone('+919876543210')).toBe('+919876543210');
    expect(normalizeContactPhone('+1 9876543210')).toBeNull();
    expect(normalizeContactPhone('98765\u000743210')).toBeNull();
    expect(validateContactPhone('12345')).toBe('communities.validation.phoneInvalid');
    expect(validateContactPhone('+91-98765 43210')).toBeNull();
  });

  it('validates email syntax, length and preserves local-part case', () => {
    expect(normalizeContactEmail('  Admin.Desk@Society.IN  ')).toBe('Admin.Desk@Society.IN');
    expect(validateContactEmail('  ')).toBe('communities.validation.emailRequired');
    expect(
      validateContactEmail(
        `${'a'.repeat(64)}@${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.example.com`,
      ),
    ).toBe('communities.validation.emailTooLong');
    expect(validateContactEmail('bad-email')).toBe('communities.validation.emailInvalid');
    expect(validateContactEmail('a@b@c.com')).toBe('communities.validation.emailInvalid');
    expect(validateContactEmail('.dot@example.com')).toBe('communities.validation.emailInvalid');
    expect(validateContactEmail('a..b@example.com')).toBe('communities.validation.emailInvalid');
    expect(validateContactEmail(`${'a'.repeat(65)}@example.com`)).toBe('communities.validation.emailInvalid');
    expect(validateContactEmail('user@localhost')).toBe('communities.validation.emailInvalid');
    expect(validateContactEmail('user@example.1')).toBe('communities.validation.emailInvalid');
    expect(validateContactEmail('user@-bad.com')).toBe('communities.validation.emailInvalid');
    expect(validateContactEmail('user\u0007@example.com')).toBe('communities.validation.emailInvalid');
    expect(validateContactEmail('Office.Admin@SriSai.org')).toBeNull();
  });
});

it('normalizes a valid form and rejects an invalid form', () => {
  expect(validateCreateCommunityForm(VALID_FORM)).toEqual({});
  expect(normalizeCreateCommunityForm(VALID_FORM)).toEqual({
    name: 'Sri Sai Avenue',
    address: 'Plot 14, Madhapur\nHyderabad',
    stateCode: 'IN-TG',
    pinCode: '500081',
    contactPhone: '+919876543210',
    contactEmail: 'Office.Admin@SriSai.org',
  });
  expect(normalizeCreateCommunityForm({ ...VALID_FORM, pinCode: '000000' })).toBeNull();
});
