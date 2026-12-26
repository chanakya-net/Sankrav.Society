import type { CreateFieldName } from '../communities.errors';
import {
  normalizeContactEmail,
  normalizeContactPhone,
  validateContactEmail,
  validateContactPhone,
} from '../shared/community-contact.validation';
import {
  hasControlCharacters,
  normalizeCommunityName,
  validateCommunityName,
} from '../shared/community-name.validation';
import { isValidIndianStateCode } from './indian-states';

export {
  normalizeContactEmail,
  normalizeContactPhone,
  validateContactEmail,
  validateContactPhone,
} from '../shared/community-contact.validation';

export interface CreateCommunityFormValue {
  readonly name: string;
  readonly address: string;
  readonly stateCode: string;
  readonly pinCode: string;
  readonly contactPhone: string;
  readonly contactEmail: string;
}

export type CreateCommunityErrors = Readonly<Partial<Record<CreateFieldName, string>>>;

const ADDRESS_MAX_LENGTH = 500;
const PIN_REGEX = /^[1-9]\d{5}$/;

export function normalizeAddress(raw: string): string {
  return raw.replaceAll('\r\n', '\n').replaceAll('\r', '\n').trim();
}

export function validateAddress(raw: string): string | null {
  const lineNormalized = raw.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  if (hasControlCharacters(lineNormalized, true)) {
    return 'communities.validation.addressInvalidChars';
  }
  const trimmed = lineNormalized.trim();
  if (trimmed.length === 0) {
    return 'communities.validation.addressRequired';
  }
  if (trimmed.length > ADDRESS_MAX_LENGTH) {
    return 'communities.validation.addressTooLong';
  }
  return null;
}

export function validateStateCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return 'communities.validation.stateRequired';
  }
  if (hasControlCharacters(raw, false) || !isValidIndianStateCode(trimmed)) {
    return 'communities.validation.stateInvalid';
  }
  return null;
}

export function normalizePinCode(raw: string): string {
  return raw.trim();
}

export function validatePinCode(raw: string): string | null {
  if (hasControlCharacters(raw, false)) {
    return 'communities.validation.pinInvalid';
  }
  const trimmed = normalizePinCode(raw);
  if (trimmed.length === 0) {
    return 'communities.validation.pinRequired';
  }
  if (!PIN_REGEX.test(trimmed)) {
    return 'communities.validation.pinInvalid';
  }
  return null;
}

export function validateCreateCommunityForm(form: CreateCommunityFormValue): CreateCommunityErrors {
  const errors: Partial<Record<CreateFieldName, string>> = {};
  const checks: readonly [CreateFieldName, string | null][] = [
    ['name', validateCommunityName(form.name)],
    ['address', validateAddress(form.address)],
    ['stateCode', validateStateCode(form.stateCode)],
    ['pinCode', validatePinCode(form.pinCode)],
    ['contactPhone', validateContactPhone(form.contactPhone)],
    ['contactEmail', validateContactEmail(form.contactEmail)],
  ];
  for (const [field, error] of checks) {
    if (error) {
      errors[field] = error;
    }
  }
  return errors;
}

export function normalizeCreateCommunityForm(form: CreateCommunityFormValue): CreateCommunityFormValue | null {
  const errors = validateCreateCommunityForm(form);
  if (Object.keys(errors).length > 0) {
    return null;
  }
  const phone = normalizeContactPhone(form.contactPhone);
  if (!phone) {
    return null;
  }
  return {
    name: normalizeCommunityName(form.name),
    address: normalizeAddress(form.address),
    stateCode: form.stateCode.trim(),
    pinCode: normalizePinCode(form.pinCode),
    contactPhone: phone,
    contactEmail: normalizeContactEmail(form.contactEmail),
  };
}
