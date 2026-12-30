import type { CommunityDetail, CommunitySummary, CreateCommunityRequest } from '@sankrav.society/api';
import type { Router } from '@angular/router';
import { EMPTY, catchError, switchMap, takeUntil, tap, type Observable } from 'rxjs';
import type { CommunitiesApi } from '../../core/communities-api';
import type { Login } from '../../core/login';
import {
  extractHttpStatus,
  isAmbiguousTransportError,
  isAntiforgeryError,
  isCsrfTokenFetchError,
  mapCreateErrorKey,
  mapCreateServerFieldErrors,
  mapOwnerServerFieldErrors,
  normalizeCommunityId,
  upsertCommunitySummary,
} from './communities.errors';
import {
  CLEARED_ADD_OWNERS_STATE,
  CLEARED_MAINTENANCE_STATE,
  CLEARED_RENAME_STATE,
  clearedOwnersListState,
  fingerprintCreate,
  invalidateInFlightList,
  toCommunitySummary,
  type CommunitiesState,
  type CreateCommunityFields,
  type CreateCommunitySubmission,
  type LoadOwnersRequest,
} from './communities.store.model';

export interface DeniedRefreshRequest {
  readonly rawId: string;
  readonly normalizedTarget: string;
  readonly epoch: number;
  readonly suspendedGen: number;
  readonly source: 'owners' | 'addOwners' | 'rename' | 'maintenance';
  readonly onRevoked?: () => void;
}

export interface CommunitiesStoreRuntime {
  readonly getState: () => CommunitiesState;
  readonly patch: (partial: Partial<CommunitiesState>) => void;
  readonly api: CommunitiesApi;
  readonly login: Login;
  readonly router: Router;
  readonly reset$: Observable<void>;
  readonly leaveHome$: Observable<void>;
  readonly reset: () => void;
  readonly handleExpired: () => void;
  readonly handleLostMembership: (epoch: number) => void;
  readonly reloadOwners: (request: LoadOwnersRequest) => void;
  readonly triggerDeniedRefresh: (request: DeniedRefreshRequest | null) => void;
  readonly cancelOwners: () => void;
  readonly cancelAddOwners: () => void;
  readonly cancelRename: () => void;
  readonly cancelMaintenance: () => void;
  readonly markSkipNextListRefresh: () => void;
}

export function applyLostMembership(ctx: CommunitiesStoreRuntime, epoch: number, reloadList: () => void): void {
  const current = ctx.getState();
  if (current.sessionEpoch !== epoch) {
    return;
  }
  ctx.triggerDeniedRefresh(null);
  ctx.cancelOwners();
  ctx.cancelAddOwners();
  ctx.cancelRename();
  ctx.cancelMaintenance();
  ctx.patch({
    activeId: null,
    activeDetail: null,
    selectedCommunityId: null,
    detailStatus: 'idle',
    detailError: null,
    detailGeneration: current.detailGeneration + 1,
    accessGeneration: current.accessGeneration + 1,
    accessSuspendedForId: null,
    ...clearedOwnersListState(current),
    ...CLEARED_ADD_OWNERS_STATE,
    ...CLEARED_RENAME_STATE,
    ...CLEARED_MAINTENANCE_STATE,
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
  ctx.triggerDeniedRefresh(null);
  ctx.cancelOwners();
  const clearedWrites = {
    accessGeneration: state.accessGeneration + 1,
    accessSuspendedForId: null,
    ...clearedOwnersListState(state),
    ...CLEARED_ADD_OWNERS_STATE,
    ...CLEARED_RENAME_STATE,
    ...CLEARED_MAINTENANCE_STATE,
  };
  if (!rawId) {
    ctx.patch({
      activeId: null,
      activeDetail: null,
      detailStatus: 'idle',
      detailError: null,
      detailGeneration: generation,
      ...clearedWrites,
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
    ...clearedWrites,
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
    accessGeneration: current.accessGeneration + 1,
    accessSuspendedForId: null,
    items,
    ...listUpdate,
  });
  if (detail.roles.includes('Administrator') && detail.canRename) {
    ctx.reloadOwners({ communityId: detail.id });
  }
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
  ownersCount: number,
  epoch: number,
  onCreated?: () => void,
): Observable<readonly CommunitySummary[]> {
  const reconcileGeneration = ctx.getState().listGeneration + 1;
  ctx.patch({
    listGeneration: reconcileGeneration,
    createStatus: 'reconciling',
    createError: null,
    createFieldErrors: {},
    createOwnerErrors: [],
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
        createOwnerErrors: [],
        notice: { kind: 'created', name: createdName, ownersCount },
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

function buildCreateRequest(fields: CreateCommunityFields, requestId: string): CreateCommunityRequest {
  const base: CreateCommunityRequest = {
    name: fields.name,
    address: fields.address,
    stateCode: fields.stateCode,
    pinCode: fields.pinCode,
    contactPhone: fields.contactPhone,
    contactEmail: fields.contactEmail,
    requestId,
  };
  if (fields.owners && fields.owners.length > 0) {
    return { ...base, owners: fields.owners };
  }
  return base;
}

export function runCreateCommunity(
  ctx: CommunitiesStoreRuntime,
  submission: CreateCommunitySubmission,
): Observable<unknown> {
  const { fields, onCreated } = submission;
  const state = ctx.getState();
  const epoch = state.sessionEpoch;
  const ownersCount = fields.owners?.length ?? 0;
  const payloadFingerprint = fingerprintCreate(fields);
  const existing = state.pendingCreate;
  if (existing && existing.createdCommunityId && existing.payloadFingerprint === payloadFingerprint) {
    return runReconcileAfterCreate(
      ctx,
      existing.createdCommunityId,
      existing.createdCommunityName ?? fields.name,
      existing.ownersCount,
      epoch,
      onCreated ?? existing.onCreated,
    );
  }
  const reuseId =
    existing !== null && existing.createdCommunityId === null && existing.payloadFingerprint === payloadFingerprint;
  const requestId = reuseId ? existing.requestId : crypto.randomUUID();
  const wasAmbiguous = reuseId && existing.ambiguous;
  ctx.patch({
    createStatus: 'submitting',
    createError: null,
    createFieldErrors: {},
    createOwnerErrors: [],
    pendingCreate: {
      requestId,
      payloadFingerprint,
      payload: fields,
      createdCommunityId: null,
      createdCommunityName: null,
      ownersCount,
      ambiguous: wasAmbiguous,
      onCreated,
    },
  });
  return ctx.api.create(buildCreateRequest(fields, requestId)).pipe(
    takeUntil(ctx.reset$),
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
          payload: fields,
          createdCommunityId: created.id,
          createdCommunityName: created.name,
          ownersCount,
          ambiguous: false,
          onCreated,
        },
      });
      return runReconcileAfterCreate(ctx, created.id, created.name, ownersCount, epoch, onCreated);
    }),
    catchError(error => handleCreateError(ctx, error, epoch, submission.onError)),
  );
}

function applyCreateCsrfFetchError(
  ctx: CommunitiesStoreRuntime,
  current: CommunitiesState,
  onError?: CreateCommunitySubmission['onError'],
): Observable<never> {
  const prior = current.pendingCreate;
  ctx.patch({
    createStatus: 'error',
    createError:
      prior?.ambiguous === true
        ? 'communities.errors.antiforgeryAmbiguous'
        : 'communities.errors.antiforgery',
    createFieldErrors: {},
    createOwnerErrors: [],
    pendingCreate: prior,
  });
  onError?.({ hasStep1FieldErrors: false, ownerErrors: [] });
  return EMPTY;
}

function nextPendingCreate(
  pending: CommunitiesState['pendingCreate'],
  error: unknown,
  status: number,
): CommunitiesState['pendingCreate'] {
  if (!pending) {
    return null;
  }
  const csrfError = status === 403 && isAntiforgeryError(error);
  const ambiguous = isAmbiguousTransportError(error) || (csrfError && pending.ambiguous);
  return ambiguous || csrfError ? { ...pending, ambiguous } : null;
}

function handleCreateError(
  ctx: CommunitiesStoreRuntime,
  error: unknown,
  epoch: number,
  onError?: CreateCommunitySubmission['onError'],
): Observable<never> {
  const current = ctx.getState();
  if (current.sessionEpoch !== epoch) {
    return EMPTY;
  }
  const status = extractHttpStatus(error);
  if (status === 401) {
    ctx.handleExpired();
    return EMPTY;
  }
  if (isCsrfTokenFetchError(error)) {
    return applyCreateCsrfFetchError(ctx, current, onError);
  }
  const nextPending = nextPendingCreate(current.pendingCreate, error, status);
  const csrfAmbiguous =
    status === 403 && isAntiforgeryError(error) && nextPending?.ambiguous === true;
  const createFieldErrors = status === 400 ? mapCreateServerFieldErrors(error) : {};
  const createOwnerErrors = status === 400 || status === 409 ? mapOwnerServerFieldErrors(error) : [];
  ctx.patch({
    createStatus: 'error',
    createError: csrfAmbiguous ? 'communities.errors.antiforgeryAmbiguous' : mapCreateErrorKey(error),
    createFieldErrors,
    createOwnerErrors,
    pendingCreate: nextPending,
  });
  onError?.({
    hasStep1FieldErrors: Object.keys(createFieldErrors).length > 0,
    ownerErrors: createOwnerErrors,
  });
  return EMPTY;
}
