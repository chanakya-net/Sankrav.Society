import type { OwnerFieldServerError } from '../communities.errors';
import {
  OWNER_FIELD_ORDER,
  type OwnerDraftRow,
  type OwnerFieldName,
  type OwnerRowErrors,
} from './owner-batch.validation';

export type TouchedOwnerFields = Readonly<Record<string, Readonly<Partial<Record<OwnerFieldName, boolean>>>>>;

export function ownerFieldKey(rowId: string, field: OwnerFieldName): string {
  return `${rowId}:${field}`;
}

export function pruneTouchedOwnerFields(
  touched: TouchedOwnerFields,
  rows: readonly OwnerDraftRow[],
): TouchedOwnerFields {
  const liveIds = new Set(rows.map(row => row.id));
  const keys = Object.keys(touched);
  if (keys.every(id => liveIds.has(id))) {
    return touched;
  }
  const next: Record<string, Readonly<Partial<Record<OwnerFieldName, boolean>>>> = {};
  for (const id of keys) {
    if (liveIds.has(id)) {
      next[id] = touched[id];
    }
  }
  return next;
}

export function pruneClearedServerKeys(
  cleared: ReadonlySet<string>,
  rows: readonly OwnerDraftRow[],
): ReadonlySet<string> {
  if (cleared.size === 0) {
    return cleared;
  }
  const liveIds = new Set(rows.map(row => row.id));
  let changed = false;
  const next = new Set<string>();
  for (const entry of cleared) {
    const rowId = entry.split(':', 1)[0];
    if (liveIds.has(rowId)) {
      next.add(entry);
    } else {
      changed = true;
    }
  }
  return changed ? next : cleared;
}

export function mapServerOwnerErrorsByRowId(
  serverErrors: readonly OwnerFieldServerError[],
  submittedRowIds: readonly string[],
  clearedKeys: ReadonlySet<string>,
): Readonly<Record<string, OwnerRowErrors>> {
  const byRow: Record<string, Partial<Record<OwnerFieldName, string>>> = {};
  for (const err of serverErrors) {
    const rowId = submittedRowIds[err.index];
    if (!rowId || clearedKeys.has(ownerFieldKey(rowId, err.field))) {
      continue;
    }
    const existing = byRow[rowId] ?? {};
    if (!existing[err.field]) {
      existing[err.field] = err.messageKey;
    }
    byRow[rowId] = existing;
  }
  return byRow;
}

export function resolveVisibleOwnerErrors(
  rows: readonly OwnerDraftRow[],
  clientRowErrors: Readonly<Record<string, OwnerRowErrors>>,
  serverRowErrors: Readonly<Record<string, OwnerRowErrors>>,
  touched: TouchedOwnerFields,
  submitted: boolean,
): Readonly<Record<string, OwnerRowErrors>> {
  const visible: Record<string, OwnerRowErrors> = {};
  for (const row of rows) {
    const client = clientRowErrors[row.id] ?? {};
    const server = serverRowErrors[row.id] ?? {};
    const touchedRow = touched[row.id] ?? {};
    const merged: Partial<Record<OwnerFieldName, string>> = {};
    for (const field of OWNER_FIELD_ORDER) {
      if (submitted || touchedRow[field]) {
        const message = client[field] ?? server[field];
        if (message) {
          merged[field] = message;
        }
      } else if (server[field]) {
        merged[field] = server[field];
      }
    }
    if (Object.keys(merged).length > 0) {
      visible[row.id] = merged;
    }
  }
  return visible;
}

export function findFirstInvalidOwnerField(
  rows: readonly OwnerDraftRow[],
  errorsByRow: Readonly<Record<string, OwnerRowErrors>>,
): { readonly rowId: string; readonly field: OwnerFieldName } | null {
  for (const row of rows) {
    const rowErr = errorsByRow[row.id];
    if (!rowErr) {
      continue;
    }
    for (const field of OWNER_FIELD_ORDER) {
      if (rowErr[field]) {
        return { rowId: row.id, field };
      }
    }
  }
  return null;
}
