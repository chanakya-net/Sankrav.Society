import type { CreateFieldName } from '../communities.errors';
import {
  hasControlCharacters,
  normalizeCommunityName,
  validateCommunityName,
} from '../shared/community-name.validation';
import { isValidIndianStateCode } from './indian-states';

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
const EMAIL_MAX_LENGTH = 254;
const EMAIL_LOCAL_MAX_LENGTH = 64;
const PIN_REGEX = /^[1-9]\d{5}$/;
const DOMESTIC_PHONE_REGEX = /^\d{10}$/;
const PLUS91_PHONE_REGEX = /^\+91\d{10}$/;
const EMAIL_LOCAL_REGEX = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const EMAIL_DOMAIN_LABEL_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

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

export function normalizeContactPhone(raw: string): string | null {
  if (hasControlCharacters(raw, false)) {
    return null;
  }
  const compact = raw.trim().replaceAll(/[ -]/g, '');
  if (DOMESTIC_PHONE_REGEX.test(compact)) {
    return `+91${compact}`;
  }
  if (PLUS91_PHONE_REGEX.test(compact)) {
    return compact;
  }
  return null;
}

export function validateContactPhone(raw: string): string | null {
  if (raw.trim().length === 0) {
    return 'communities.validation.phoneRequired';
  }
  return normalizeContactPhone(raw) === null ? 'communities.validation.phoneInvalid' : null;
}

export function normalizeContactEmail(raw: string): string {
  return raw.trim();
}

export function validateContactEmail(raw: string): string | null {
  if (hasControlCharacters(raw, false)) {
    return 'communities.validation.emailInvalid';
  }
  const trimmed = normalizeContactEmail(raw);
  if (trimmed.length === 0) {
    return 'communities.validation.emailRequired';
  }
  if (trimmed.length > EMAIL_MAX_LENGTH) {
    return 'communities.validation.emailTooLong';
  }
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex !== trimmed.lastIndexOf('@')) {
    return 'communities.validation.emailInvalid';
  }
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (!isValidEmailLocal(local) || !isValidEmailDomain(domain)) {
    return 'communities.validation.emailInvalid';
  }
  return null;
}

function isValidEmailLocal(local: string): boolean {
  if (local.length > EMAIL_LOCAL_MAX_LENGTH || local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return false;
  }
  return EMAIL_LOCAL_REGEX.test(local);
}

function isValidEmailDomain(domain: string): boolean {
  const labels = domain.split('.');
  if (labels.length < 2) {
    return false;
  }
  const tld = labels[labels.length - 1];
  if (tld.length < 2 || !/^[A-Za-z]+$/.test(tld)) {
    return false;
  }
  return labels.every(label => EMAIL_DOMAIN_LABEL_REGEX.test(label));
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
