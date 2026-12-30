import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, catchError, exhaustMap, pipe, takeUntil, tap, type Observable } from 'rxjs';
import {
  extractHttpStatus,
  isAmbiguousTransportError,
  isAntiforgeryError,
  isCsrfTokenFetchError,
  isUnitMissingError,
  mapMaintenanceErrorKey,
  normalizeCommunityId,
} from './communities.errors';
import {
  CLEARED_MAINTENANCE_STATE,
  isKeptFlat,
  type FillMaintenancePayload,
  type MaintenanceReview,
  type SetUnitMaintenancePayload,
} from './communities.store.model';
import type { CommunitiesStoreRuntime } from './communities.store.ops';
import { suspendAndRefreshAfterDenied } from './communities.store.owners.ops';

/** `stop$` must fire on reset, lost access and leaving Home, so a result always belongs to the open community. */
export function createMaintenanceMethods(ctx: CommunitiesStoreRuntime, stop$: Observable<void>) {
  return {
    fillMaintenance: rxMethod<FillMaintenancePayload>(
      pipe(exhaustMap(payload => runFillMaintenance(ctx, payload).pipe(takeUntil(stop$)))),
    ),
    setUnitMaintenance: rxMethod<SetUnitMaintenancePayload>(
      pipe(exhaustMap(payload => runSetUnitMaintenance(ctx, payload).pipe(takeUntil(stop$)))),
    ),
  };
}

function runFillMaintenance(
  ctx: CommunitiesStoreRuntime,
  payload: FillMaintenancePayload,
): Observable<unknown> {
  ctx.patch({ maintenanceStatus: 'submitting', maintenanceError: null });
  return ctx.api.fillMaintenance(payload.communityId, { amount: payload.amount }).pipe(
    tap(result => {
      ctx.patch({
        ...CLEARED_MAINTENANCE_STATE,
        maintenanceReview: { ...result, amount: payload.amount, editedUnits: [] },
      });
      reloadRegister(ctx, payload.communityId);
      payload.onComplete?.();
    }),
    catchError(error => handleMaintenanceError(ctx, error, payload)),
  );
}

function runSetUnitMaintenance(
  ctx: CommunitiesStoreRuntime,
  payload: SetUnitMaintenancePayload,
): Observable<unknown> {
  const { communityId, unitNumber, amount } = payload;
  ctx.patch({ maintenanceStatus: 'submitting', maintenanceError: null });
  return ctx.api.setUnitMaintenance(communityId, { unitNumber, amount }).pipe(
    tap(() => {
      applySavedUnit(ctx, payload);
      payload.onComplete?.();
    }),
    catchError(error => handleMaintenanceError(ctx, error, payload)),
  );
}

function applySavedUnit(ctx: CommunitiesStoreRuntime, payload: SetUnitMaintenancePayload): void {
  const { communityId, unitNumber, amount } = payload;
  const current = ctx.getState();
  ctx.patch({
    ...CLEARED_MAINTENANCE_STATE,
    // Update in place so rows brought in by Load more stay on screen.
    owners: current.owners.map(row =>
      row.unitNumber === unitNumber ? { ...row, monthlyMaintenance: amount } : row,
    ),
    maintenanceReview: reviewAfterEdit(current.maintenanceReview, payload),
    notice: { kind: 'maintenanceSaved', unitNumber },
  });
  if (current.ownersStatus === 'loading' || current.ownersLoadingMore) {
    // A read that began before this save could bring back the old amount.
    reloadRegister(ctx, communityId);
  }
}

function reviewAfterEdit(
  review: MaintenanceReview | null,
  { unitNumber, previousAmount }: SetUnitMaintenancePayload,
): MaintenanceReview | null {
  if (!review) {
    return null;
  }
  const wasKept = isKeptFlat(review, { unitNumber, monthlyMaintenance: previousAmount });
  const keptCount = review.keptCount - (wasKept ? 1 : 0);
  return keptCount > 0
    ? {
        ...review,
        keptCount,
        kept: review.kept.filter(row => row.unitNumber !== unitNumber),
        editedUnits: [...review.editedUnits, unitNumber],
      }
    : null;
}

function reloadRegister(ctx: CommunitiesStoreRuntime, communityId: string): void {
  if (ctx.login.sensitiveViewConcealed()) {
    // Residents are not requested until the session is verified, which reloads the register itself.
    return;
  }
  ctx.reloadOwners({ communityId, query: ctx.getState().ownersQuery });
}

function handleMaintenanceError(
  ctx: CommunitiesStoreRuntime,
  error: unknown,
  payload: FillMaintenancePayload | SetUnitMaintenancePayload,
): Observable<never> {
  const epoch = ctx.getState().sessionEpoch;
  const status = extractHttpStatus(error);
  if (status === 401) {
    ctx.handleExpired();
    return EMPTY;
  }
  const fetchingToken = isCsrfTokenFetchError(error);
  if (status === 404 && !fetchingToken && !isUnitMissingError(error)) {
    ctx.handleLostMembership(epoch);
    return EMPTY;
  }
  if (status === 403 && !fetchingToken && !isAntiforgeryError(error)) {
    const target = normalizeCommunityId(payload.communityId);
    // The page closes its dialogs when access is suspended, so there is no completion left to report.
    return suspendAndRefreshAfterDenied(ctx, payload.communityId, target, epoch, 'maintenance');
  }
  ctx.patch({ maintenanceStatus: 'error', maintenanceError: mapMaintenanceErrorKey(error) });
  if (isAmbiguousTransportError(error)) {
    reloadRegister(ctx, payload.communityId);
  }
  return EMPTY;
}
