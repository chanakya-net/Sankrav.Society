import type { ApiErrorResponse, CommunitySummary } from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';

export type CreateFieldName = 'name' | 'address' | 'stateCode' | 'pinCode' | 'contactPhone' | 'contactEmail';

export function extractErrorCode(error: unknown): string | null {
  if (!(error instanceof HttpErrorResponse)) {
    return null;
  }
  const body = error.error as ApiErrorResponse | null | undefined;
  return typeof body?.code === 'string' && body.code.length > 0 ? body.code : null;
}

export function extractHttpStatus(error: unknown): number {
  return error instanceof HttpErrorResponse ? error.status : 0;
}

export function isAntiforgeryError(error: unknown): boolean {
  const code = extractErrorCode(error)?.toLowerCase() ?? '';
  return code === 'community.csrf' || code.includes('csrf') || code.includes('antiforgery');
}

export function mapCreateServerFieldErrors(error: unknown): Readonly<Partial<Record<CreateFieldName, string>>> {
  const code = extractErrorCode(error)?.toLowerCase() ?? '';
  if (!code) {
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

export function mapCreateErrorKey(error: unknown): string {
  const status = extractHttpStatus(error);
  if (status === 400) {
    return 'communities.errors.createValidation';
  }
  if (status === 403 && isAntiforgeryError(error)) {
    return 'communities.errors.antiforgery';
  }
  if (status === 409) {
    return 'communities.errors.createConflict';
  }
  return 'communities.errors.createFailed';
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
