import type { CommunityDetail, CommunitySummary } from '@sankrav.society/api';
import type { Router } from '@angular/router';
import { EMPTY, catchError, switchMap, tap, type Observable } from 'rxjs';
import type { CommunitiesApi } from '../../core/communities-api';
import type { Login } from '../../core/login';
import {
  extractHttpStatus,
  isAntiforgeryError,
  mapCreateErrorKey,
  mapCreateServerFieldErrors,
  mapRenameErrorKey,
  normalizeCommunityId,
  upsertCommunitySummary,
} from './communities.errors';
import {
  fingerprintCreate,
  toCommunitySummary,
  type CommunitiesState,
  type CreateCommunitySubmission,
  type RenameCommunityPayload,
} from './communities.store.model';

export interface CommunitiesStoreRuntime {
  readonly getState: () => CommunitiesState;
  readonly patch: (partial: Partial<CommunitiesState>) => void;
  readonly api: CommunitiesApi;
  readonly login: Login;
  readonly router: Router;
  readonly reset: () => void;
  readonly handleExpired: () => void;
  readonly handleLostMembership: (epoch: number) => void;
  readonly markSkipNextListRefresh: () => void;
}

function invalidateInFlightList(
  current: CommunitiesState,
): Pick<CommunitiesState, 'listGeneration' | 'listStatus'> {
  return {
    listGeneration: current.listGeneration + 1,
    listStatus: current.listStatus === 'loading' ? 'idle' : current.listStatus,
  };
}

export function applyLostMembership(ctx: CommunitiesStoreRuntime, epoch: number, reloadList: () => void): void {
  const current = ctx.getState();
  if (current.sessionEpoch !== epoch) {
    return;
  }
  ctx.patch({
    activeId: null,
    activeDetail: null,
    selectedCommunityId: null,
    detailStatus: 'idle',
    detailError: null,
    detailGeneration: current.detailGeneration + 1,
    renameStatus: 'idle',
    renameError: null,
    renameConflict: null,
    renameTargetId: null,
    notice: { kind: 'accessChanged' },
  });
  ctx.markSkipNextListRefresh();
  reloadList();
  void ctx.router.navigate(['/app/communities'], { replaceUrl: true });
}

export function runLoadList(ctx: CommunitiesStoreRuntime): Observable<readonly CommunitySummary[]> {
  const state = ctx.getState();
  const epoch = state.sessionEpoch;
  const generation = state.listGeneration + 1;
  ctx.patch({ listGeneration: generation, listStatus: 'loading', listError: null });
  return ctx.api.list().pipe(
    tap(items => {
      const current = ctx.getState();
      if (current.sessionEpoch !== epoch || current.listGeneration !== generation) {
        return;
      }
      ctx.patch({ items, listStatus: 'loaded', listError: null, hasLoadedList: true });
    }),
    catchError(error => {
      const current = ctx.getState();
      if (current.sessionEpoch !== epoch || current.listGeneration !== generation) {
        return EMPTY;
      }
      if (extractHttpStatus(error) === 401) {
        ctx.handleExpired();
        return EMPTY;
      }
      ctx.patch({ listStatus: 'error', listError: 'communities.errors.unavailable' });
      return EMPTY;
    }),
  );
}

export function runLoadDetail(
  ctx: CommunitiesStoreRuntime,
  rawId: string | null,
): Observable<CommunityDetail> {
  const state = ctx.getState();
  const epoch = state.sessionEpoch;
  const generation = state.detailGeneration + 1;
  const clearedRename = {
    renameStatus: 'idle' as const,
    renameError: null,
    renameConflict: null,
    renameTargetId: null,
  };
  if (!rawId) {
    ctx.patch({
      activeId: null,
      activeDetail: null,
      detailStatus: 'idle',
      detailError: null,
      detailGeneration: generation,
      ...clearedRename,
    });
    return EMPTY;
  }
  const normalizedId = normalizeCommunityId(rawId);
  ctx.patch({
    activeId: normalizedId,
    selectedCommunityId: normalizedId,
    activeDetail: null,
    detailStatus: 'loading',
    detailError: null,
    detailGeneration: generation,
    ...clearedRename,
  });
  return ctx.api.getDetail(rawId).pipe(
    tap(detail => applyDetailResult(ctx, detail, normalizedId, epoch, generation)),
    catchError(error => handleDetailError(ctx, error, normalizedId, epoch, generation)),
  );
}

function applyDetailResult(
  ctx: CommunitiesStoreRuntime,
  detail: CommunityDetail,
  expectedId: string,
  epoch: number,
  generation: number,
): void {
  const current = ctx.getState();
  if (
    current.sessionEpoch !== epoch ||
    current.detailGeneration !== generation ||
    current.activeId !== expectedId
  ) {
    return;
  }
  const responseId = normalizeCommunityId(detail.id);
  if (responseId !== expectedId) {
    ctx.patch({
      activeDetail: null,
      detailStatus: 'error',
      detailError: 'communities.errors.detailUnavailable',
    });
    return;
  }
  const items = current.hasLoadedList
    ? upsertCommunitySummary(current.items, toCommunitySummary(detail))
    : current.items;
  const listUpdate =
    current.hasLoadedList || current.listStatus === 'loading' ? invalidateInFlightList(current) : {};
  ctx.patch({
    activeId: responseId,
    selectedCommunityId: responseId,
    activeDetail: detail,
    detailStatus: 'loaded',
    detailError: null,
    items,
    ...listUpdate,
  });
}

function handleDetailError(
  ctx: CommunitiesStoreRuntime,
  error: unknown,
  expectedId: string,
  epoch: number,
  generation: number,
): Observable<never> {
  const current = ctx.getState();
  if (
    current.sessionEpoch !== epoch ||
    current.detailGeneration !== generation ||
    current.activeId !== expectedId
  ) {
    return EMPTY;
  }
  const status = extractHttpStatus(error);
  if (status === 401) {
    ctx.handleExpired();
    return EMPTY;
  }
  if (status === 404 || status === 403) {
    ctx.handleLostMembership(epoch);
    return EMPTY;
  }
  ctx.patch({ detailStatus: 'error', detailError: 'communities.errors.detailUnavailable' });
  return EMPTY;
}

export function runReconcileAfterCreate(
  ctx: CommunitiesStoreRuntime,
  createdId: string,
  createdName: string,
  epoch: number,
  onCreated?: () => void,
): Observable<readonly CommunitySummary[]> {
  const reconcileGeneration = ctx.getState().listGeneration + 1;
  ctx.patch({
    listGeneration: reconcileGeneration,
    createStatus: 'reconciling',
    createError: null,
    createFieldErrors: {},
  });
  return ctx.api.list().pipe(
    tap(items => {
      const current = ctx.getState();
      if (current.sessionEpoch !== epoch) {
        return;
      }
      const nextItems = current.listGeneration === reconcileGeneration ? items : current.items;
      ctx.patch({
        items: nextItems,
        listStatus: 'loaded',
        listError: null,
        hasLoadedList: true,
        pendingCreate: null,
        createStatus: 'idle',
        createError: null,
        createFieldErrors: {},
        notice: { kind: 'created', name: createdName },
      });
      onCreated?.();
      void ctx.router.navigate(['/app/communities', createdId]);
    }),
    catchError(error => {
      if (ctx.getState().sessionEpoch !== epoch) {
        return EMPTY;
      }
      if (extractHttpStatus(error) === 401) {
        ctx.handleExpired();
        return EMPTY;
      }
      ctx.patch({ createStatus: 'error', createError: 'communities.errors.refreshAfterCreate' });
      return EMPTY;
    }),
  );
}

export function runCreateCommunity(
  ctx: CommunitiesStoreRuntime,
  submission: CreateCommunitySubmission,
): Observable<unknown> {
  const { fields, onCreated } = submission;
  const state = ctx.getState();
  const epoch = state.sessionEpoch;
  const payloadFingerprint = fingerprintCreate(fields);
  const existing = state.pendingCreate;
  if (existing && existing.createdCommunityId && existing.payloadFingerprint === payloadFingerprint) {
    return runReconcileAfterCreate(
      ctx,
      existing.createdCommunityId,
      existing.createdCommunityName ?? fields.name,
      epoch,
      onCreated,
    );
  }
  const reuseId =
    existing && existing.createdCommunityId === null && existing.payloadFingerprint === payloadFingerprint;
  const requestId = reuseId ? existing.requestId : crypto.randomUUID();
  ctx.patch({
    createStatus: 'submitting',
    createError: null,
    createFieldErrors: {},
    pendingCreate: {
      requestId,
      payloadFingerprint,
      createdCommunityId: null,
      createdCommunityName: null,
    },
  });
  return ctx.api.create({ ...fields, requestId }).pipe(
    switchMap(created => {
      const current = ctx.getState();
      if (current.sessionEpoch !== epoch) {
        return EMPTY;
      }
      ctx.patch({
        selectedCommunityId: normalizeCommunityId(created.id),
        items: upsertCommunitySummary(current.items, toCommunitySummary(created)),
        ...invalidateInFlightList(current),
        pendingCreate: {
          requestId,
          payloadFingerprint,
          createdCommunityId: created.id,
          createdCommunityName: created.name,
        },
      });
      return runReconcileAfterCreate(ctx, created.id, created.name, epoch, onCreated);
    }),
    catchError(error => handleCreateError(ctx, error, epoch)),
  );
}

function handleCreateError(ctx: CommunitiesStoreRuntime, error: unknown, epoch: number): Observable<never> {
  const current = ctx.getState();
  if (current.sessionEpoch !== epoch) {
    return EMPTY;
  }
  const status = extractHttpStatus(error);
  if (status === 401) {
    ctx.handleExpired();
    return EMPTY;
  }
  const clearAttempt = status === 400 || status === 409;
  ctx.patch({
    createStatus: 'error',
    createError: mapCreateErrorKey(error),
    createFieldErrors: status === 400 ? mapCreateServerFieldErrors(error) : {},
    pendingCreate: clearAttempt ? null : current.pendingCreate,
  });
  return EMPTY;
}

export function runRenameCommunity(
  ctx: CommunitiesStoreRuntime,
  payload: RenameCommunityPayload,
): Observable<unknown> {
  const epoch = ctx.getState().sessionEpoch;
  const { communityId, name, version, onComplete } = payload;
  const normalizedTarget = normalizeCommunityId(communityId);
  ctx.patch({
    renameStatus: 'submitting',
    renameError: null,
    renameConflict: null,
    renameTargetId: normalizedTarget,
  });
  return ctx.api.rename(communityId, { name, version }).pipe(
    tap(updated => {
      const current = ctx.getState();
      if (current.sessionEpoch !== epoch) {
        return;
      }
      const items = upsertCommunitySummary(current.items, toCommunitySummary(updated));
      const activeDetail = current.activeId === normalizedTarget ? updated : current.activeDetail;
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
    catchError(error => handleRenameError(ctx, error, payload, epoch)),
  );
}

function handleRenameError(
  ctx: CommunitiesStoreRuntime,
  error: unknown,
  payload: RenameCommunityPayload,
  epoch: number,
): Observable<unknown> {
  if (ctx.getState().sessionEpoch !== epoch) {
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
  if (status === 409) {
    return refreshAfterRenameIssue(ctx, payload, 'conflict', epoch);
  }
  if (status === 403 && !isAntiforgeryError(error)) {
    return refreshAfterRenameIssue(ctx, payload, 'forbidden', epoch);
  }
  ctx.patch({
    renameStatus: 'error',
    renameError: mapRenameErrorKey(error),
    renameTargetId: null,
  });
  return EMPTY;
}

function refreshAfterRenameIssue(
  ctx: CommunitiesStoreRuntime,
  payload: RenameCommunityPayload,
  reason: 'conflict' | 'forbidden',
  epoch: number,
): Observable<unknown> {
  return ctx.api.getDetail(payload.communityId).pipe(
    tap(latest => applyRenameRefresh(ctx, latest, payload, reason, epoch)),
    catchError(refreshError => handleRenameRefreshError(ctx, refreshError, reason, epoch)),
  );
}

function applyRenameRefresh(
  ctx: CommunitiesStoreRuntime,
  latest: CommunityDetail,
  payload: RenameCommunityPayload,
  reason: 'conflict' | 'forbidden',
  epoch: number,
): void {
  const current = ctx.getState();
  if (current.sessionEpoch !== epoch) {
    return;
  }
  const normalizedTarget = normalizeCommunityId(payload.communityId);
  const items = upsertCommunitySummary(current.items, toCommunitySummary(latest));
  const activeDetail = current.activeId === normalizedTarget ? latest : current.activeDetail;
  const listUpdate = invalidateInFlightList(current);
  if (!latest.canRename) {
    ctx.patch({
      items,
      ...listUpdate,
      activeDetail,
      renameStatus: 'idle',
      renameError: null,
      renameConflict: null,
      renameTargetId: null,
      notice: { kind: 'permissionsChanged' },
    });
    payload.onComplete?.();
    return;
  }
  if (reason === 'conflict') {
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
    return;
  }
  ctx.patch({
    items,
    ...listUpdate,
    activeDetail,
    renameStatus: 'error',
    renameError: 'communities.errors.renameFailed',
    renameConflict: null,
    renameTargetId: null,
  });
}

function handleRenameRefreshError(
  ctx: CommunitiesStoreRuntime,
  refreshError: unknown,
  reason: 'conflict' | 'forbidden',
  epoch: number,
): Observable<never> {
  if (ctx.getState().sessionEpoch !== epoch) {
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
    renameError:
      reason === 'conflict'
        ? 'communities.errors.renameConflictReloadFailed'
        : 'communities.errors.renameFailed',
    renameConflict: null,
    renameTargetId: null,
  });
  return EMPTY;
}
