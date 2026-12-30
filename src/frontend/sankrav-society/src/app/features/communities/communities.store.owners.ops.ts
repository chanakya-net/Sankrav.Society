import type { CommunityDetail, CommunityOwnerRecord, CommunityOwnersPage } from '@sankrav.society/api';
import { EMPTY, catchError, takeUntil, tap, type Observable } from 'rxjs';
import {
  extractHttpStatus,
  isAmbiguousTransportError,
  isAntiforgeryError,
  isCsrfTokenFetchError,
  mapAddOwnersErrorKey,
  mapOwnerServerFieldErrors,
  normalizeCommunityId,
  upsertCommunitySummary,
} from './communities.errors';
import {
  CLEARED_ADD_OWNERS_STATE,
  CLEARED_MAINTENANCE_STATE,
  CLEARED_RENAME_STATE,
  clearedOwnersListState,
  fingerprintOwners,
  invalidateInFlightList,
  toCommunitySummary,
  type AddOwnersPayload,
  type CommunitiesState,
  type LoadOwnersRequest,
} from './communities.store.model';
import type { CommunitiesStoreRuntime, DeniedRefreshRequest } from './communities.store.ops';

export const OWNERS_PAGE_SIZE = 25;

function mergeOwnerRows(
  existing: readonly CommunityOwnerRecord[],
  incoming: readonly CommunityOwnerRecord[],
): readonly CommunityOwnerRecord[] {
  const seen = new Set(existing.map(row => row.unitNumber));
  const merged = [...existing];
  for (const row of incoming) {
    if (!seen.has(row.unitNumber)) {
      seen.add(row.unitNumber);
      merged.push(row);
    }
  }
  return merged;
}

function shouldKeepOwnersRows(
  state: ReturnType<CommunitiesStoreRuntime['getState']>,
  normalizedTarget: string,
  query: string,
  append: boolean,
  reverify: boolean,
): boolean {
  if (reverify || state.ownersTargetId !== normalizedTarget || state.accessSuspendedForId === normalizedTarget) {
    return false;
  }
  return append || state.ownersQuery === query;
}

export function runLoadOwners(
  ctx: CommunitiesStoreRuntime,
  request: LoadOwnersRequest | null,
): Observable<unknown> {
  const state = ctx.getState();
  if (!request) {
    ctx.patch(clearedOwnersListState(state));
    return EMPTY;
  }
  const normalizedTarget = normalizeCommunityId(request.communityId);
  if (state.activeId !== normalizedTarget) {
    return EMPTY;
  }
  const epoch = state.sessionEpoch;
  const generation = state.ownersGeneration + 1;
  const query = request.query?.trim() ?? '';
  const append = request.append === true;
  const reverify = request.reverify === true || state.ownersReverifyRequired;
  const keepRows = shouldKeepOwnersRows(state, normalizedTarget, query, append, reverify);

  ctx.patch({
    owners: keepRows ? state.owners : [],
    ownersNextCursor: append ? state.ownersNextCursor : null,
    ownersQuery: query,
    ownersStatus: append ? state.ownersStatus : 'loading',
    ownersLoadingMore: append,
    ownersReverifyRequired: reverify,
    ownersError: null,
    ownersGeneration: generation,
    ownersTargetId: normalizedTarget,
  });

  return ctx.api
    .listOwners(request.communityId, {
      limit: state.registerView === 'count' ? 0 : OWNERS_PAGE_SIZE,
      after: append ? request.after ?? null : null,
      q: query || null,
    })
    .pipe(
      tap(page => applyLoadOwnersSuccess(ctx, page, normalizedTarget, append, epoch, generation)),
      catchError(error =>
        handleLoadOwnersError(ctx, error, request.communityId, normalizedTarget, epoch, generation),
      ),
    );
}

function applyLoadOwnersSuccess(
  ctx: CommunitiesStoreRuntime,
  page: CommunityOwnersPage,
  normalizedTarget: string,
  append: boolean,
  epoch: number,
  generation: number,
): void {
  const current = ctx.getState();
  if (
    current.sessionEpoch !== epoch ||
    current.ownersGeneration !== generation ||
    current.activeId !== normalizedTarget ||
    current.accessSuspendedForId === normalizedTarget ||
    ctx.login.sensitiveViewConcealed?.() === true
  ) {
    return;
  }
  const nextOwners = append ? mergeOwnerRows(current.owners, page.items) : page.items;
  const cursorShifted =
    append &&
    (page.filteredCount !== current.ownersFilteredCount ||
      (page.nextCursor === null && nextOwners.length < page.filteredCount));
  if (cursorShifted) {
    ctx.patch({
      ownersTotalCount: page.totalCount,
      ownersFilteredCount: page.filteredCount,
      ownersNextCursor: null,
      ownersLoadingMore: false,
    });
    ctx.reloadOwners({
      communityId: current.activeDetail?.id ?? normalizedTarget,
      query: current.ownersQuery,
    });
    return;
  }
  ctx.patch({
    owners: nextOwners,
    ownersTotalCount: page.totalCount,
    ownersFilteredCount: page.filteredCount,
    ownersNextCursor: page.nextCursor,
    ownersLoadingMore: false,
    ownersReverifyRequired: false,
    ownersStatus: 'loaded',
    ownersError: null,
    ownersTargetId: normalizedTarget,
  });
}

function handleLoadOwnersError(
  ctx: CommunitiesStoreRuntime,
  error: unknown,
  rawId: string,
  normalizedTarget: string,
  epoch: number,
  generation: number,
): Observable<unknown> {
  const current = ctx.getState();
  if (
    current.sessionEpoch !== epoch ||
    current.ownersGeneration !== generation ||
    current.activeId !== normalizedTarget
  ) {
    return EMPTY;
  }
  const status = extractHttpStatus(error);
  if (status === 401) {
    ctx.handleExpired();
    return EMPTY;
  }
  if (status === 404) {
    ctx.handleLostMembership(epoch);
    return EMPTY;
  }
  if (status === 403) {
    return suspendAndRefreshAfterDenied(ctx, rawId, normalizedTarget, epoch, 'owners');
  }
  ctx.patch({
    ownersStatus: 'error',
    ownersLoadingMore: false,
    ownersError: 'communities.errors.ownersLoadUnavailable',
  });
  return EMPTY;
}

export function suspendAndRefreshAfterDenied(
  ctx: CommunitiesStoreRuntime,
  rawId: string,
  normalizedTarget: string,
  epoch: number,
  source: DeniedRefreshRequest['source'],
  onRevoked?: () => void,
): Observable<never> {
  const current = ctx.getState();
  if (current.sessionEpoch !== epoch || current.activeId !== normalizedTarget) {
    return EMPTY;
  }
  if (source !== 'owners') {
    ctx.cancelOwners();
  }
  if (source !== 'addOwners') {
    ctx.cancelAddOwners();
  }
  if (source !== 'rename') {
    ctx.cancelRename();
  }
  if (source !== 'maintenance') {
    ctx.cancelMaintenance();
  }
  const afterCancel = ctx.getState();
  const suspendedGen = afterCancel.accessGeneration + 1;
  ctx.patch({
    ...clearedOwnersListState(afterCancel),
    ...CLEARED_ADD_OWNERS_STATE,
    ...CLEARED_RENAME_STATE,
    ...CLEARED_MAINTENANCE_STATE,
    accessGeneration: suspendedGen,
    accessSuspendedForId: normalizedTarget,
  });
  ctx.triggerDeniedRefresh({ rawId, normalizedTarget, epoch, suspendedGen, source, onRevoked });
  return EMPTY;
}

export function runDeniedDetailRefresh(
  ctx: CommunitiesStoreRuntime,
  meta: DeniedRefreshRequest,
): Observable<unknown> {
  return ctx.api.getDetail(meta.rawId).pipe(
    takeUntil(ctx.reset$),
    tap(latest => applyDeniedDetailRefresh(ctx, latest, meta)),
    catchError(err => handleDeniedDetailRefreshError(ctx, err, meta)),
  );
}

function deniedSourceError(meta: DeniedRefreshRequest): Partial<CommunitiesState> {
  switch (meta.source) {
    case 'addOwners':
      return {
        addOwnersStatus: 'error',
        addOwnersError: 'communities.errors.addOwnersFailed',
        addOwnersTargetId: meta.normalizedTarget,
      };
    case 'rename':
      return { renameStatus: 'error', renameError: 'communities.errors.renameFailed', renameTargetId: null };
    case 'maintenance':
      return { maintenanceStatus: 'error', maintenanceError: 'communities.errors.maintenanceFailed' };
    case 'owners':
      return { ownersStatus: 'error', ownersError: 'communities.errors.ownersLoadUnavailable' };
  }
}

function applyDeniedDetailRefresh(
  ctx: CommunitiesStoreRuntime,
  latest: CommunityDetail,
  meta: DeniedRefreshRequest,
): void {
  const current = ctx.getState();
  if (
    current.sessionEpoch !== meta.epoch ||
    current.activeId !== meta.normalizedTarget ||
    current.accessGeneration !== meta.suspendedGen
  ) {
    return;
  }
  const items = upsertCommunitySummary(current.items, toCommunitySummary(latest));
  const listUpdate = invalidateInFlightList(current);
  const isAdmin = latest.roles.includes('Administrator') && latest.canRename;
  if (!isAdmin) {
    ctx.patch({
      items,
      ...listUpdate,
      activeDetail: latest,
      accessSuspendedForId: null,
      ...clearedOwnersListState(current),
      ...CLEARED_ADD_OWNERS_STATE,
      ...CLEARED_RENAME_STATE,
      ...CLEARED_MAINTENANCE_STATE,
      notice: { kind: 'permissionsChanged' },
    });
    meta.onRevoked?.();
    return;
  }
  ctx.patch({
    items,
    ...listUpdate,
    activeDetail: latest,
    accessSuspendedForId: null,
    ...deniedSourceError(meta),
  });
  if (meta.source !== 'owners') {
    ctx.reloadOwners({ communityId: latest.id });
  }
}

function handleDeniedDetailRefreshError(
  ctx: CommunitiesStoreRuntime,
  refreshError: unknown,
  meta: DeniedRefreshRequest,
): Observable<never> {
  const current = ctx.getState();
  if (
    current.sessionEpoch !== meta.epoch ||
    current.activeId !== meta.normalizedTarget ||
    current.accessGeneration !== meta.suspendedGen
  ) {
    return EMPTY;
  }
  const status = extractHttpStatus(refreshError);
  if (status === 401) {
    ctx.handleExpired();
    return EMPTY;
  }
  if (status === 404 || status === 403) {
    ctx.handleLostMembership(meta.epoch);
    return EMPTY;
  }
  ctx.patch({
    ...clearedOwnersListState(current),
    ...CLEARED_ADD_OWNERS_STATE,
    accessSuspendedForId: meta.normalizedTarget,
    detailStatus: 'error',
    detailError: 'communities.errors.detailUnavailable',
  });
  return EMPTY;
}

export function runAddOwners(
  ctx: CommunitiesStoreRuntime,
  payload: AddOwnersPayload,
): Observable<unknown> {
  const state = ctx.getState();
  const epoch = state.sessionEpoch;
  const accessGeneration = state.accessGeneration;
  const normalizedTarget = normalizeCommunityId(payload.communityId);
  const payloadFingerprint = fingerprintOwners(payload.owners);
  const existing = state.pendingAddOwners;
  const reuseId =
    existing !== null &&
    existing.communityId === normalizedTarget &&
    existing.payloadFingerprint === payloadFingerprint;
  const requestId = reuseId ? existing.requestId : crypto.randomUUID();
  const wasAmbiguous = reuseId && existing.ambiguous;

  ctx.patch({
    addOwnersStatus: 'submitting',
    addOwnersError: null,
    addOwnersFieldErrors: [],
    addOwnersTargetId: normalizedTarget,
    pendingAddOwners: {
      communityId: normalizedTarget,
      requestId,
      payloadFingerprint,
      owners: payload.owners,
      ambiguous: wasAmbiguous,
      onComplete: payload.onComplete,
    },
  });

  return ctx.api.addOwners(payload.communityId, { requestId, owners: payload.owners }).pipe(
    takeUntil(ctx.reset$),
    tap(updated => applyAddOwnersSuccess(ctx, updated, normalizedTarget, payload, epoch, accessGeneration)),
    catchError(error => handleAddOwnersError(ctx, error, normalizedTarget, payload, epoch, accessGeneration)),
  );
}

function applyAddOwnersSuccess(
  ctx: CommunitiesStoreRuntime,
  updated: CommunityDetail,
  normalizedTarget: string,
  payload: AddOwnersPayload,
  epoch: number,
  accessGeneration: number,
): void {
  const current = ctx.getState();
  if (
    current.sessionEpoch !== epoch ||
    current.activeId !== normalizedTarget ||
    current.accessGeneration !== accessGeneration ||
    current.accessSuspendedForId === normalizedTarget
  ) {
    return;
  }
  const items = upsertCommunitySummary(current.items, toCommunitySummary(updated));
  ctx.patch({
    items,
    ...invalidateInFlightList(current),
    activeDetail: updated,
    accessSuspendedForId: null,
    ...CLEARED_ADD_OWNERS_STATE,
    notice: { kind: 'ownersAdded', name: updated.name, count: payload.owners.length },
  });
  ctx.reloadOwners({ communityId: updated.id, query: current.ownersQuery });
  payload.onComplete?.();
}

function nextPendingAddOwners(
  pending: ReturnType<CommunitiesStoreRuntime['getState']>['pendingAddOwners'],
  error: unknown,
  status: number,
): ReturnType<CommunitiesStoreRuntime['getState']>['pendingAddOwners'] {
  if (!pending) {
    return null;
  }
  if (isCsrfTokenFetchError(error)) {
    return pending;
  }
  const csrfError = status === 403 && isAntiforgeryError(error);
  const ambiguous = isAmbiguousTransportError(error) || (csrfError && pending.ambiguous);
  return ambiguous || csrfError ? { ...pending, ambiguous } : null;
}

function applyAddOwnersCsrfFetchError(
  ctx: CommunitiesStoreRuntime,
  normalizedTarget: string,
  payload: AddOwnersPayload,
): Observable<never> {
  const prior = ctx.getState().pendingAddOwners;
  ctx.patch({
    addOwnersStatus: 'error',
    addOwnersError: prior?.ambiguous
      ? 'communities.errors.antiforgeryAmbiguous'
      : 'communities.errors.antiforgery',
    addOwnersFieldErrors: [],
    addOwnersTargetId: normalizedTarget,
    pendingAddOwners: prior,
  });
  payload.onError?.([]);
  return EMPTY;
}

function isStaleAddOwners(
  current: ReturnType<CommunitiesStoreRuntime['getState']>,
  epoch: number,
  normalizedTarget: string,
  accessGeneration: number,
): boolean {
  return (
    current.sessionEpoch !== epoch ||
    current.activeId !== normalizedTarget ||
    current.accessGeneration !== accessGeneration
  );
}

function handleAddOwnersError(
  ctx: CommunitiesStoreRuntime,
  error: unknown,
  normalizedTarget: string,
  payload: AddOwnersPayload,
  epoch: number,
  accessGeneration: number,
): Observable<unknown> {
  const current = ctx.getState();
  if (isStaleAddOwners(current, epoch, normalizedTarget, accessGeneration)) {
    return EMPTY;
  }
  const status = extractHttpStatus(error);
  if (status === 401) {
    ctx.handleExpired();
    return EMPTY;
  }
  if (status === 404) {
    ctx.handleLostMembership(epoch);
    return EMPTY;
  }
  if (isCsrfTokenFetchError(error)) {
    return applyAddOwnersCsrfFetchError(ctx, normalizedTarget, payload);
  }
  if (status === 403 && !isAntiforgeryError(error)) {
    return suspendAndRefreshAfterDenied(
      ctx,
      payload.communityId,
      normalizedTarget,
      epoch,
      'addOwners',
      payload.onComplete,
    );
  }
  const ownerErrors = status === 400 || status === 409 ? mapOwnerServerFieldErrors(error) : [];
  const nextPending = nextPendingAddOwners(current.pendingAddOwners, error, status);
  const csrfAmbiguous = status === 403 && isAntiforgeryError(error) && nextPending?.ambiguous === true;
  ctx.patch({
    addOwnersStatus: 'error',
    addOwnersError: csrfAmbiguous ? 'communities.errors.antiforgeryAmbiguous' : mapAddOwnersErrorKey(error),
    addOwnersFieldErrors: ownerErrors,
    addOwnersTargetId: normalizedTarget,
    pendingAddOwners: nextPending,
  });
  payload.onError?.(ownerErrors);
  return EMPTY;
}
