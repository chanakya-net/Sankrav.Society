import type { ApiErrorResponse, CommunitySummary } from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';
import { CsrfTokenFetchError } from '../../core/communities-api';
import type { OwnerFieldName } from './shared/owner-batch.validation';

export type CreateFieldName = 'name' | 'address' | 'stateCode' | 'pinCode' | 'contactPhone' | 'contactEmail';

export interface OwnerFieldServerError {
  readonly index: number;
  readonly field: OwnerFieldName;
  readonly messageKey: string;
}

const OWNER_FIELD_PATH_REGEX = /^owners\[(\d+)\]\.(unitNumber|ownerName|mobile|email)$/i;

const OWNER_FIELD_CANONICAL: Readonly<Record<string, OwnerFieldName>> = {
  unitnumber: 'unitNumber',
  ownername: 'ownerName',
  mobile: 'mobile',
  email: 'email',
};

const CREATE_FIELD_BY_PATH: Readonly<Record<string, readonly [CreateFieldName, string]>> = {
  name: ['name', 'communities.validation.nameInvalidChars'],
  address: ['address', 'communities.validation.addressInvalidChars'],
  statecode: ['stateCode', 'communities.validation.stateInvalid'],
  pincode: ['pinCode', 'communities.validation.pinInvalid'],
  contactphone: ['contactPhone', 'communities.validation.phoneInvalid'],
  contactemail: ['contactEmail', 'communities.validation.emailInvalid'],
};

export function extractErrorCode(error: unknown): string | null {
  if (!(error instanceof HttpErrorResponse)) {
    return null;
  }
  const body = error.error as ApiErrorResponse | null | undefined;
  return typeof body?.code === 'string' && body.code.length > 0 ? body.code : null;
}

export function extractErrorFields(error: unknown): readonly string[] {
  if (!(error instanceof HttpErrorResponse)) {
    return [];
  }
  const body = error.error as ApiErrorResponse | null | undefined;
  if (!Array.isArray(body?.fields)) {
    return [];
  }
  return body.fields.filter((field): field is string => typeof field === 'string' && field.length > 0);
}

export function isCsrfTokenFetchError(error: unknown): error is CsrfTokenFetchError {
  return error instanceof CsrfTokenFetchError;
}

export function extractHttpStatus(error: unknown): number {
  const actual = isCsrfTokenFetchError(error) ? error.causeError : error;
  return actual instanceof HttpErrorResponse ? actual.status : 0;
}

export function isAmbiguousTransportError(error: unknown): boolean {
  if (isCsrfTokenFetchError(error)) {
    return false;
  }
  const status = extractHttpStatus(error);
  return status === 0 || status === 408 || status >= 500 || (status >= 200 && status < 300);
}

export function isAntiforgeryError(error: unknown): boolean {
  const code = extractErrorCode(error)?.toLowerCase() ?? '';
  return code === 'community.csrf' || code.includes('csrf') || code.includes('antiforgery');
}

export function isUnitExistsError(error: unknown): boolean {
  return extractErrorCode(error)?.toLowerCase() === 'community.unitexists';
}

export function mapCreateServerFieldErrors(error: unknown): Readonly<Partial<Record<CreateFieldName, string>>> {
  const mapped: Partial<Record<CreateFieldName, string>> = {};
  for (const field of extractErrorFields(error)) {
    const hit = CREATE_FIELD_BY_PATH[field.trim().toLowerCase()];
    if (hit) {
      mapped[hit[0]] = hit[1];
    }
  }
  if (Object.keys(mapped).length > 0) {
    return mapped;
  }
  const code = extractErrorCode(error)?.toLowerCase() ?? '';
  if (!code || code.includes('owner') || code.includes('.unit')) {
    return {};
  }
  if (code.includes('name')) {
    return { name: 'communities.validation.nameInvalidChars' };
  }
  if (code.includes('address')) {
    return { address: 'communities.validation.addressInvalidChars' };
  }
  if (code.includes('state')) {
    return { stateCode: 'communities.validation.stateInvalid' };
  }
  if (code.includes('pin')) {
    return { pinCode: 'communities.validation.pinInvalid' };
  }
  if (code.includes('phone')) {
    return { contactPhone: 'communities.validation.phoneInvalid' };
  }
  if (code.includes('email')) {
    return { contactEmail: 'communities.validation.emailInvalid' };
  }
  return {};
}

function ownerFieldErrorKey(field: OwnerFieldName, unitExists: boolean): string {
  switch (field) {
    case 'unitNumber':
      return unitExists ? 'communities.validation.ownerUnitExists' : 'communities.validation.ownerUnitInvalid';
    case 'ownerName':
      return 'communities.validation.ownerNameInvalid';
    case 'mobile':
      return 'communities.validation.phoneInvalid';
    case 'email':
      return 'communities.validation.emailInvalid';
  }
}

export function mapOwnerServerFieldErrors(error: unknown): readonly OwnerFieldServerError[] {
  const fields = extractErrorFields(error);
  if (fields.length === 0) {
    return [];
  }
  const unitExists = isUnitExistsError(error);
  const results: OwnerFieldServerError[] = [];
  for (const rawPath of fields) {
    const match = OWNER_FIELD_PATH_REGEX.exec(rawPath.trim());
    if (!match) {
      continue;
    }
    const index = Number.parseInt(match[1], 10);
    const canonical = OWNER_FIELD_CANONICAL[match[2].toLowerCase()];
    if (!Number.isSafeInteger(index) || !canonical) {
      continue;
    }
    results.push({
      index,
      field: canonical,
      messageKey: ownerFieldErrorKey(canonical, unitExists),
    });
  }
  return results;
}

export function mapCreateErrorKey(error: unknown): string {
  const status = extractHttpStatus(error);
  if (status === 400) {
    return mapOwnerServerFieldErrors(error).length > 0
      ? 'communities.errors.ownersValidation'
      : 'communities.errors.createValidation';
  }
  if (status === 403 && isAntiforgeryError(error)) {
    return 'communities.errors.antiforgery';
  }
  if (status === 409) {
    return isUnitExistsError(error) ? 'communities.errors.ownersUnitExists' : 'communities.errors.createConflict';
  }
  if (isAmbiguousTransportError(error)) {
    return 'communities.errors.createAmbiguous';
  }
  return 'communities.errors.createFailed';
}

export function mapAddOwnersErrorKey(error: unknown): string {
  const status = extractHttpStatus(error);
  if (status === 400) {
    return 'communities.errors.ownersValidation';
  }
  if (status === 403 && isAntiforgeryError(error)) {
    return 'communities.errors.antiforgery';
  }
  if (status === 409) {
    return isUnitExistsError(error) ? 'communities.errors.ownersUnitExists' : 'communities.errors.addOwnersConflict';
  }
  if (isAmbiguousTransportError(error)) {
    return 'communities.errors.addOwnersAmbiguous';
  }
  return 'communities.errors.addOwnersFailed';
}

export function mapRenameErrorKey(error: unknown): string {
  const status = extractHttpStatus(error);
  if (status === 400) {
    return 'communities.errors.renameValidation';
  }
  if (status === 403 && isAntiforgeryError(error)) {
    return 'communities.errors.antiforgery';
  }
  return 'communities.errors.renameFailed';
}

export function isUnitMissingError(error: unknown): boolean {
  return extractErrorCode(error)?.toLowerCase() === 'community.unitmissing';
}

export function mapMaintenanceErrorKey(error: unknown): string {
  if (isCsrfTokenFetchError(error) || isAntiforgeryError(error)) {
    return 'communities.errors.antiforgery';
  }
  if (isUnitMissingError(error)) {
    return 'communities.errors.maintenanceUnitMissing';
  }
  if (extractHttpStatus(error) === 400) {
    return 'communities.validation.maintenanceInvalid';
  }
  return isAmbiguousTransportError(error)
    ? 'communities.errors.maintenanceUnconfirmed'
    : 'communities.errors.maintenanceFailed';
}

export function normalizeCommunityId(id: string): string {
  return id.trim().toLowerCase();
}

export function normalizeNameKey(name: string): string {
  return name.trim().toLocaleLowerCase();
}

export function shortCommunityRef(id: string): string {
  const compact = id.replaceAll('-', '').trim();
  return (compact.slice(0, 8) || id.slice(0, 8)).toUpperCase();
}

export function sortCommunities(items: readonly CommunitySummary[]): readonly CommunitySummary[] {
  return [...items].sort((left, right) => {
    const byName = left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
    if (byName !== 0) {
      return byName;
    }
    return left.id.localeCompare(right.id);
  });
}

export function upsertCommunitySummary(
  items: readonly CommunitySummary[],
  summary: CommunitySummary,
): readonly CommunitySummary[] {
  const targetId = normalizeCommunityId(summary.id);
  const without = items.filter(item => normalizeCommunityId(item.id) !== targetId);
  return sortCommunities([...without, summary]);
}

export function findDuplicateNameKeys(items: readonly CommunitySummary[]): ReadonlySet<string> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = normalizeNameKey(item.name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const duplicates = new Set<string>();
  for (const [key, count] of counts) {
    if (count > 1) {
      duplicates.add(key);
    }
  }
  return duplicates;
}
