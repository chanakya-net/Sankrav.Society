import { hasControlCharacters } from './community-name.validation';

const EMAIL_MAX_LENGTH = 254;
const EMAIL_LOCAL_MAX_LENGTH = 64;
const DOMESTIC_PHONE_REGEX = /^\d{10}$/;
const PLUS91_PHONE_REGEX = /^\+91\d{10}$/;
const EMAIL_LOCAL_REGEX = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const EMAIL_DOMAIN_LABEL_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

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
  return validateNonEmptyEmail(trimmed);
}

export function normalizeOptionalEmail(raw: string): string | null {
  const trimmed = normalizeContactEmail(raw);
  return trimmed.length === 0 ? null : trimmed;
}

export function validateOptionalEmail(raw: string): string | null {
  if (hasControlCharacters(raw, false)) {
    return 'communities.validation.emailInvalid';
  }
  const trimmed = normalizeContactEmail(raw);
  if (trimmed.length === 0) {
    return null;
  }
  return validateNonEmptyEmail(trimmed);
}

function validateNonEmptyEmail(trimmed: string): string | null {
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
