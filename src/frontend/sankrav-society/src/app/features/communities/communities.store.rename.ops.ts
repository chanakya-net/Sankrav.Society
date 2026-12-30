import type { CommunityDetail } from '@sankrav.society/api';
import { EMPTY, catchError, merge, takeUntil, tap, type Observable } from 'rxjs';
import {
  extractHttpStatus,
  isAntiforgeryError,
  isCsrfTokenFetchError,
  mapRenameErrorKey,
  normalizeCommunityId,
  upsertCommunitySummary,
} from './communities.errors';
import {
  CLEARED_ADD_OWNERS_STATE,
  CLEARED_MAINTENANCE_STATE,
  CLEARED_RENAME_STATE,
  clearedOwnersListState,
  invalidateInFlightList,
  toCommunitySummary,
  type RenameCommunityPayload,
} from './communities.store.model';
import type { CommunitiesStoreRuntime } from './communities.store.ops';
import { suspendAndRefreshAfterDenied } from './communities.store.owners.ops';

export function runRenameCommunity(
  ctx: CommunitiesStoreRuntime,
  payload: RenameCommunityPayload,
): Observable<unknown> {
  const state = ctx.getState();
  const epoch = state.sessionEpoch;
  const accessGeneration = state.accessGeneration;
  const { communityId, name, version, onComplete } = payload;
  const normalizedTarget = normalizeCommunityId(communityId);
  ctx.patch({
    renameStatus: 'submitting',
    renameError: null,
    renameConflict: null,
    renameTargetId: normalizedTarget,
  });
  return ctx.api.rename(communityId, { name, version }).pipe(
    takeUntil(ctx.reset$),
    tap(updated => {
      const current = ctx.getState();
      const sameTarget = current.activeId === normalizedTarget;
      const deniedActive =
        sameTarget &&
        (current.accessGeneration !== accessGeneration ||
          current.accessSuspendedForId === normalizedTarget);
      if (current.sessionEpoch !== epoch || deniedActive) {
        return;
      }
      const items = upsertCommunitySummary(current.items, toCommunitySummary(updated));
      const activeDetail = sameTarget ? updated : current.activeDetail;
      ctx.patch({
        items,
        ...invalidateInFlightList(current),
        activeDetail,
        renameStatus: 'idle',
        renameError: null,
        renameConflict: null,
        renameTargetId: null,
        notice: { kind: 'renamed', name: updated.name },
      });
      onComplete?.();
    }),
    catchError(error => handleRenameError(ctx, error, payload, epoch, accessGeneration)),
  );
}

function handleRenameError(
  ctx: CommunitiesStoreRuntime,
  error: unknown,
  payload: RenameCommunityPayload,
  epoch: number,
  accessGeneration: number,
): Observable<unknown> {
  const current = ctx.getState();
  if (current.sessionEpoch !== epoch || current.accessGeneration !== accessGeneration) {
    return EMPTY;
  }
  const status = extractHttpStatus(error);
  if (status === 401) {
    ctx.handleExpired();
    return EMPTY;
  }
  if (isCsrfTokenFetchError(error)) {
    ctx.patch({
      renameStatus: 'error',
      renameError: 'communities.errors.antiforgery',
      renameTargetId: null,
    });
    return EMPTY;
  }
  if (status === 404) {
    ctx.handleLostMembership(epoch);
    return EMPTY;
  }
  if (status === 409) {
    return refreshAfterRenameConflict(
      ctx,
      payload,
      normalizeCommunityId(payload.communityId),
      epoch,
      accessGeneration,
    );
  }
  if (status === 403 && !isAntiforgeryError(error)) {
    return suspendAndRefreshAfterDenied(
      ctx,
      payload.communityId,
      normalizeCommunityId(payload.communityId),
      epoch,
      'rename',
      payload.onComplete,
    );
  }
  ctx.patch({
    renameStatus: 'error',
    renameError: mapRenameErrorKey(error),
    renameTargetId: null,
  });
  return EMPTY;
}

function refreshAfterRenameConflict(
  ctx: CommunitiesStoreRuntime,
  payload: RenameCommunityPayload,
  normalizedTarget: string,
  epoch: number,
  accessGeneration: number,
): Observable<unknown> {
  return ctx.api.getDetail(payload.communityId).pipe(
    takeUntil(merge(ctx.reset$, ctx.leaveHome$)),
    tap(latest =>
      applyRenameConflictRefresh(ctx, latest, payload, normalizedTarget, epoch, accessGeneration),
    ),
    catchError(refreshError =>
      handleRenameRefreshError(ctx, refreshError, normalizedTarget, epoch, accessGeneration),
    ),
  );
}

function applyRenameConflictRefresh(
  ctx: CommunitiesStoreRuntime,
  latest: CommunityDetail,
  payload: RenameCommunityPayload,
  normalizedTarget: string,
  epoch: number,
  accessGeneration: number,
): void {
  const current = ctx.getState();
  if (
    current.sessionEpoch !== epoch ||
    current.accessGeneration !== accessGeneration ||
    current.accessSuspendedForId === normalizedTarget
  ) {
    return;
  }
  const items = upsertCommunitySummary(current.items, toCommunitySummary(latest));
  const activeDetail = current.activeId === normalizedTarget ? latest : current.activeDetail;
  const listUpdate = invalidateInFlightList(current);
  if (!latest.canRename) {
    ctx.patch({
      items,
      ...listUpdate,
      activeDetail,
      ...clearedOwnersListState(current),
      ...CLEARED_ADD_OWNERS_STATE,
      ...CLEARED_RENAME_STATE,
      ...CLEARED_MAINTENANCE_STATE,
      notice: { kind: 'permissionsChanged' },
    });
    payload.onComplete?.();
    return;
  }
  ctx.patch({
    items,
    ...listUpdate,
    activeDetail,
    renameStatus: 'conflict',
    renameError: null,
    renameConflict: {
      communityId: payload.communityId,
      latestName: latest.name,
      latestVersion: latest.version,
      attemptedName: payload.name,
    },
    renameTargetId: null,
  });
}

function handleRenameRefreshError(
  ctx: CommunitiesStoreRuntime,
  refreshError: unknown,
  normalizedTarget: string,
  epoch: number,
  accessGeneration: number,
): Observable<never> {
  const current = ctx.getState();
  if (
    current.sessionEpoch !== epoch ||
    current.accessGeneration !== accessGeneration ||
    current.accessSuspendedForId === normalizedTarget
  ) {
    return EMPTY;
  }
  const refreshStatus = extractHttpStatus(refreshError);
  if (refreshStatus === 401) {
    ctx.handleExpired();
    return EMPTY;
  }
  if (refreshStatus === 404 || refreshStatus === 403) {
    ctx.handleLostMembership(epoch);
    return EMPTY;
  }
  ctx.patch({
    renameStatus: 'error',
    renameError: 'communities.errors.renameConflictReloadFailed',
    renameConflict: null,
    renameTargetId: null,
  });
  return EMPTY;
}
