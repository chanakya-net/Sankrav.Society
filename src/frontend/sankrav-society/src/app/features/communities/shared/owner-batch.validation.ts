import type { CommunityOwnerInput } from '@sankrav.society/api';
import {
  normalizeContactPhone,
  normalizeOptionalEmail,
  validateOptionalEmail,
} from './community-contact.validation';
import { hasControlCharacters } from './community-name.validation';

export const MAX_OWNERS_PER_BATCH = 100;
export const UNIT_NUMBER_MAX_LENGTH = 40;
export const OWNER_NAME_MAX_LENGTH = 120;

export type OwnerFieldName = 'unitNumber' | 'ownerName' | 'mobile' | 'email';

export const OWNER_FIELD_ORDER: readonly OwnerFieldName[] = [
  'unitNumber',
  'ownerName',
  'mobile',
  'email',
];

export interface OwnerDraftRow {
  readonly id: string;
  readonly unitNumber: string;
  readonly ownerName: string;
  readonly mobile: string;
  readonly email: string;
}

export type OwnerRowErrors = Readonly<Partial<Record<OwnerFieldName, string>>>;

export interface OwnerBatchValidationResult {
  readonly batchError: string | null;
  readonly rowErrors: Readonly<Record<string, OwnerRowErrors>>;
  readonly nonEmptyCount: number;
  readonly normalizedOwners: readonly CommunityOwnerInput[] | null;
  readonly submittedRowIds: readonly string[];
}

let nextOwnerRowSeq = 0;

export function createOwnerDraftRow(initial?: Partial<Omit<OwnerDraftRow, 'id'>>): OwnerDraftRow {
  nextOwnerRowSeq += 1;
  return {
    id: `owner-row-${nextOwnerRowSeq}`,
    unitNumber: initial?.unitNumber ?? '',
    ownerName: initial?.ownerName ?? '',
    mobile: initial?.mobile ?? '',
    email: initial?.email ?? '',
  };
}

export function isOwnerRowEmpty(row: OwnerDraftRow): boolean {
  return (
    row.unitNumber.trim().length === 0 &&
    row.ownerName.trim().length === 0 &&
    row.mobile.trim().length === 0 &&
    row.email.trim().length === 0
  );
}

export function hasAnyOwnerDraftData(rows: readonly OwnerDraftRow[]): boolean {
  return rows.some(row => !isOwnerRowEmpty(row));
}

const UNICODE_WHITE_SPACE_CHAR = /^\p{White_Space}$/u;

function trimDotNetWhitespace(raw: string): string {
  let start = 0;
  let end = raw.length;
  while (start < end && UNICODE_WHITE_SPACE_CHAR.test(raw[start])) {
    start += 1;
  }
  while (end > start && UNICODE_WHITE_SPACE_CHAR.test(raw[end - 1])) {
    end -= 1;
  }
  return start === 0 && end === raw.length ? raw : raw.slice(start, end);
}

export function normalizeUnitNumber(raw: string): string {
  return trimDotNetWhitespace(raw);
}

const ASCII_LOWER = /[a-z]/g;

export function normalizeUnitKey(raw: string): string {
  return trimDotNetWhitespace(raw).replace(ASCII_LOWER, ch => ch.toUpperCase());
}

export function validateOwnerUnitNumber(raw: string): string | null {
  if (hasControlCharacters(raw, false)) {
    return 'communities.validation.ownerUnitInvalidChars';
  }
  const trimmed = normalizeUnitNumber(raw);
  if (trimmed.length === 0) {
    return 'communities.validation.ownerUnitRequired';
  }
  if (trimmed.length > UNIT_NUMBER_MAX_LENGTH) {
    return 'communities.validation.ownerUnitTooLong';
  }
  return null;
}

export function normalizeOwnerName(raw: string): string {
  return raw.trim();
}

export function validateOwnerName(raw: string): string | null {
  if (hasControlCharacters(raw, false)) {
    return 'communities.validation.ownerNameInvalidChars';
  }
  const trimmed = normalizeOwnerName(raw);
  if (trimmed.length === 0) {
    return 'communities.validation.ownerNameRequired';
  }
  if (trimmed.length > OWNER_NAME_MAX_LENGTH) {
    return 'communities.validation.ownerNameTooLong';
  }
  return null;
}

export function validateOwnerMobile(raw: string): string | null {
  if (raw.trim().length === 0) {
    return 'communities.validation.ownerMobileRequired';
  }
  return normalizeContactPhone(raw) === null ? 'communities.validation.phoneInvalid' : null;
}

function findDuplicateUnitRowIds(rows: readonly OwnerDraftRow[]): ReadonlySet<string> {
  const unitRows = new Map<string, string[]>();
  for (const row of rows) {
    if (isOwnerRowEmpty(row)) {
      continue;
    }
    if (validateOwnerUnitNumber(row.unitNumber) !== null) {
      continue;
    }
    const key = normalizeUnitKey(row.unitNumber);
    const list = unitRows.get(key);
    if (list) {
      list.push(row.id);
    } else {
      unitRows.set(key, [row.id]);
    }
  }
  const duplicates = new Set<string>();
  for (const ids of unitRows.values()) {
    if (ids.length > 1) {
      for (const id of ids) {
        duplicates.add(id);
      }
    }
  }
  return duplicates;
}

function validateNonEmptyRow(row: OwnerDraftRow, isDuplicateUnit: boolean): OwnerRowErrors {
  const errors: Partial<Record<OwnerFieldName, string>> = {};
  const unitError = validateOwnerUnitNumber(row.unitNumber);
  if (unitError) {
    errors.unitNumber = unitError;
  } else if (isDuplicateUnit) {
    errors.unitNumber = 'communities.validation.ownerUnitDuplicate';
  }
  const nameError = validateOwnerName(row.ownerName);
  if (nameError) {
    errors.ownerName = nameError;
  }
  const mobileError = validateOwnerMobile(row.mobile);
  if (mobileError) {
    errors.mobile = mobileError;
  }
  const emailError = validateOptionalEmail(row.email);
  if (emailError) {
    errors.email = emailError;
  }
  return errors;
}

export function validateOwnerBatch(rows: readonly OwnerDraftRow[]): OwnerBatchValidationResult {
  const activeRows = rows.filter(row => !isOwnerRowEmpty(row));
  const submittedRowIds = activeRows.map(row => row.id);
  const duplicates = findDuplicateUnitRowIds(activeRows);
  const rowErrors: Record<string, OwnerRowErrors> = {};
  let hasRowErrors = false;

  for (const row of activeRows) {
    const errors = validateNonEmptyRow(row, duplicates.has(row.id));
    if (Object.keys(errors).length > 0) {
      rowErrors[row.id] = errors;
      hasRowErrors = true;
    }
  }

  if (activeRows.length === 0) {
    return {
      batchError: 'communities.validation.ownersAtLeastOne',
      rowErrors,
      nonEmptyCount: 0,
      normalizedOwners: null,
      submittedRowIds: [],
    };
  }

  if (activeRows.length > MAX_OWNERS_PER_BATCH) {
    return {
      batchError: 'communities.validation.ownersTooMany',
      rowErrors,
      nonEmptyCount: activeRows.length,
      normalizedOwners: null,
      submittedRowIds,
    };
  }

  if (hasRowErrors) {
    return {
      batchError: null,
      rowErrors,
      nonEmptyCount: activeRows.length,
      normalizedOwners: null,
      submittedRowIds,
    };
  }

  const normalizedOwners: CommunityOwnerInput[] = [];
  for (const row of activeRows) {
    const mobile = normalizeContactPhone(row.mobile);
    if (!mobile) {
      return {
        batchError: null,
        rowErrors,
        nonEmptyCount: activeRows.length,
        normalizedOwners: null,
        submittedRowIds,
      };
    }
    normalizedOwners.push({
      unitNumber: normalizeUnitNumber(row.unitNumber),
      ownerName: normalizeOwnerName(row.ownerName),
      mobile,
      email: normalizeOptionalEmail(row.email),
    });
  }

  return {
    batchError: null,
    rowErrors,
    nonEmptyCount: activeRows.length,
    normalizedOwners,
    submittedRowIds,
  };
}
