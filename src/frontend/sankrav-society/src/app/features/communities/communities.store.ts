import { DestroyRef, computed, inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { getState, patchState, signalStore, withComputed, withHooks, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, Subject, exhaustMap, filter, merge, pipe, switchMap, takeUntil, tap } from 'rxjs';
import { CommunitiesApi } from '../../core/communities-api';
import { Login } from '../../core/login';
import { findDuplicateNameKeys, normalizeNameKey, shortCommunityRef } from './communities.errors';
import {
  CLEARED_ADD_OWNERS_STATE,
  CLEARED_MAINTENANCE_STATE,
  CLEARED_RENAME_STATE,
  INITIAL_COMMUNITIES_STATE,
  type AddOwnersPayload,
  type CommunitiesState,
  type CreateCommunitySubmission,
  type LoadOwnersRequest,
  type RenameCommunityPayload,
} from './communities.store.model';
import {
  applyLostMembership,
  runCreateCommunity,
  runLoadDetail,
  runLoadList,
  type CommunitiesStoreRuntime,
  type DeniedRefreshRequest,
} from './communities.store.ops';
import { createMaintenanceMethods } from './communities.store.maintenance.ops';
import { runAddOwners, runDeniedDetailRefresh, runLoadOwners } from './communities.store.owners.ops';
import { runRenameCommunity } from './communities.store.rename.ops';

const CLEARED_CREATE_STATE: Pick<
  CommunitiesState,
  'createStatus' | 'createError' | 'createFieldErrors' | 'createOwnerErrors' | 'pendingCreate'
> = {
  createStatus: 'idle',
  createError: null,
  createFieldErrors: {},
  createOwnerErrors: [],
  pendingCreate: null,
};

function createStoreSubjects() {
  return {
    reset: new Subject<void>(),
    leaveHome: new Subject<void>(),
    ownersCancel: new Subject<void>(),
    addOwnersCancel: new Subject<void>(),
    renameCancel: new Subject<void>(),
    maintenanceCancel: new Subject<void>(),
  };
}

function createDeferredExpiryHandler(
  login: Login,
  reset: () => void,
  destroyRef: DestroyRef,
): () => void {
  let destroyed = false;
  destroyRef.onDestroy(() => {
    destroyed = true;
  });
  const expireNow = () => {
    if (destroyed) {
      return;
    }
    reset();
    void login.expireSession();
  };
  const settleDeferred = (epoch: number) => {
    if (destroyed || login.sessionEpoch() !== epoch || login.state() !== 'authenticated') {
      return;
    }
    if (login.revalidating()) {
      void login.revalidate().then(() => settleDeferred(epoch));
      return;
    }
    expireNow();
  };
  return () => {
    if (!login.revalidating()) {
      expireNow();
      return;
    }
    const epoch = login.sessionEpoch();
    void login.revalidate().then(() => settleDeferred(epoch));
  };
}

export const CommunitiesStore = signalStore(
  withState<CommunitiesState>(INITIAL_COMMUNITIES_STATE),
  withComputed((store, login = inject(Login)) => {
    const duplicateNames = computed(() => findDuplicateNameKeys(store.items()));
    return {
      duplicateNames,
      count: computed(() => store.items().length),
      isEmpty: computed(() => store.hasLoadedList() && store.listStatus() === 'loaded' && store.items().length === 0),
      canRename: computed(
        () =>
          store.activeDetail()?.canRename === true &&
          store.accessSuspendedForId() !== store.activeId(),
      ),
      canManageOwners: computed(
        () =>
          store.activeDetail()?.roles.includes('Administrator') === true &&
          store.activeDetail()?.canRename === true &&
          store.accessSuspendedForId() !== store.activeId(),
      ),
      ownersCount: computed(() => store.ownersTotalCount()),
      /** True while the session or administrator access is being re-verified, so resident details stay hidden. */
      registerConcealed: computed(() => login.sensitiveViewConcealed() || store.ownersReverifyRequired()),
      isBusyWriting: computed(
        () =>
          store.createStatus() === 'submitting' ||
          store.createStatus() === 'reconciling' ||
          store.addOwnersStatus() === 'submitting' ||
          store.renameStatus() === 'submitting' ||
          store.maintenanceStatus() === 'submitting',
      ),
      needsCreateReconcileRetry: computed(
        () => store.createStatus() === 'error' && store.pendingCreate()?.createdCommunityId != null,
      ),
      hasAmbiguousCreateRetry: computed(
        () =>
          store.createStatus() === 'error' &&
          store.pendingCreate()?.ambiguous === true &&
          store.pendingCreate()?.createdCommunityId == null,
      ),
      hasAmbiguousAddOwnersRetry: computed(
        () => store.addOwnersStatus() === 'error' && store.pendingAddOwners()?.ambiguous === true,
      ),
      activeReference: computed(() => {
        const detail = store.activeDetail();
        if (!detail || !duplicateNames().has(normalizeNameKey(detail.name))) {
          return null;
        }
        return shortCommunityRef(detail.id);
      }),
    };
  }),
  withMethods((store, api = inject(CommunitiesApi), login = inject(Login), router = inject(Router)) => {
    let skipNextListRefresh = false;
    const subjects = createStoreSubjects();
    const resetState = () => {
      skipNextListRefresh = false;
      const { sessionEpoch, registerView } = getState(store);
      patchState(store, { ...INITIAL_COMMUNITIES_STATE, sessionEpoch: sessionEpoch + 1, registerView });
    };
    const handleExpired = createDeferredExpiryHandler(login, () => reset(), inject(DestroyRef));
    const runtime: CommunitiesStoreRuntime = {
      getState: () => getState(store),
      patch: partial => patchState(store, partial),
      api,
      login,
      router,
      reset$: subjects.reset.asObservable(),
      leaveHome$: subjects.leaveHome.asObservable(),
      reset: resetState,
      handleExpired,
      handleLostMembership: epoch => applyLostMembership(runtime, epoch, () => loadList()),
      reloadOwners: request => loadOwners(request),
      triggerDeniedRefresh: request => refreshAfterDenied(request),
      cancelOwners: () => loadOwners(null),
      cancelAddOwners: () => subjects.addOwnersCancel.next(),
      cancelRename: () => subjects.renameCancel.next(),
      cancelMaintenance: () => subjects.maintenanceCancel.next(),
      markSkipNextListRefresh: () => { skipNextListRefresh = true; },
    };
    const loadList = rxMethod<boolean | void>(
      pipe(switchMap(active => (active === false ? EMPTY : runLoadList(runtime)))),
    );
    const loadDetail = rxMethod<string | null>(
      pipe(tap(() => subjects.leaveHome.next()), switchMap(id => runLoadDetail(runtime, id))),
    );
    const loadOwners = rxMethod<LoadOwnersRequest | null>(
      pipe(switchMap(req => runLoadOwners(runtime, req).pipe(takeUntil(merge(subjects.reset, subjects.ownersCancel))))),
    );
    const refreshAfterDenied = rxMethod<DeniedRefreshRequest | null>(
      pipe(switchMap(req => (req ? runDeniedDetailRefresh(runtime, req) : EMPTY))),
    );
    const createCommunity = rxMethod<CreateCommunitySubmission>(
      pipe(exhaustMap(sub => runCreateCommunity(runtime, sub).pipe(takeUntil(runtime.reset$)))),
    );
    const addOwners = rxMethod<AddOwnersPayload>(
      pipe(exhaustMap(p => runAddOwners(runtime, p).pipe(takeUntil(merge(subjects.reset, subjects.addOwnersCancel))))),
    );
    const renameCommunity = rxMethod<RenameCommunityPayload>(
      pipe(exhaustMap(p => runRenameCommunity(runtime, p).pipe(takeUntil(merge(subjects.reset, subjects.renameCancel))))),
    );
    const reset = () => {
      subjects.reset.next();
      refreshAfterDenied(null);
      loadList(false);
      loadDetail(null);
      loadOwners(null);
      resetState();
    };
    return {
      reset,
      cancelOwnersInFlight: () => subjects.ownersCancel.next(),
      loadList,
      loadDetail,
      loadOwners,
      createCommunity,
      addOwners,
      renameCommunity,
      ...createMaintenanceMethods(runtime, merge(subjects.reset, subjects.leaveHome, subjects.maintenanceCancel)),
      markSkipNextListRefresh: () => {
        skipNextListRefresh = true;
      },
      consumeSkipNextListRefresh: (): boolean => {
        const skipped = skipNextListRefresh;
        skipNextListRefresh = false;
        return skipped;
      },
    };
  }),
  withMethods(store => ({
    leaveHome: () => {
      store.loadDetail(null);
      store.loadOwners(null);
    },
    watchSessionChanges: rxMethod<number>(pipe(tap(() => store.reset()))),
    watchConcealedChanges: rxMethod<boolean>(
      pipe(
        filter(Boolean),
        tap(() => {
          if (!store.activeDetail() || !store.canManageOwners()) {
            return;
          }
          store.cancelOwnersInFlight();
          patchState(store, {
            owners: [],
            ownersNextCursor: null,
            ownersLoadingMore: false,
            ownersReverifyRequired: true,
            ownersGeneration: store.ownersGeneration() + 1,
          });
        }),
      ),
    ),
    watchSessionVerified: rxMethod<number>(
      pipe(
        tap(() => {
          const detail = store.activeDetail();
          if (detail && store.canManageOwners()) {
            store.loadOwners({ communityId: detail.id, query: store.ownersQuery(), reverify: true });
          }
        }),
      ),
    ),
  })),
  withMethods(store => ({
    retryPendingCreate: () => {
      const pending = store.pendingCreate();
      if (pending) {
        store.createCommunity({ fields: pending.payload, onCreated: pending.onCreated });
      }
    },
    dismissPendingCreate: () => patchState(store, CLEARED_CREATE_STATE),
    retryPendingAddOwners: () => {
      const pending = store.pendingAddOwners();
      if (pending) {
        store.addOwners({
          communityId: pending.communityId,
          owners: pending.owners,
          onComplete: pending.onComplete,
        });
      }
    },
    dismissPendingAddOwners: () => patchState(store, CLEARED_ADD_OWNERS_STATE),
    searchOwners: (query: string) => {
      const id = store.activeDetail()?.id;
      if (id && store.canManageOwners()) {
        store.loadOwners({ communityId: id, query });
      }
    },
    showRegisterAs: (registerView: CommunitiesState['registerView']) => patchState(store, { registerView }),
    retryOwners: () => {
      const id = store.activeDetail()?.id;
      if (id && store.canManageOwners()) {
        store.loadOwners({ communityId: id, query: store.ownersQuery(), reverify: store.ownersReverifyRequired() });
      }
    },
    loadMoreOwners: () => {
      const id = store.activeDetail()?.id;
      const cursor = store.ownersNextCursor();
      if (
        id &&
        cursor &&
        store.canManageOwners() &&
        !store.ownersReverifyRequired() &&
        store.ownersStatus() === 'loaded' &&
        !store.ownersLoadingMore()
      ) {
        store.loadOwners({
          communityId: id,
          query: store.ownersQuery(),
          after: cursor,
          append: true,
        });
      }
    },
    clearNotice: () => patchState(store, { notice: null }),
    clearCreateState: () => patchState(store, CLEARED_CREATE_STATE),
    clearAddOwnersState: () => patchState(store, CLEARED_ADD_OWNERS_STATE),
    clearRenameState: () => patchState(store, CLEARED_RENAME_STATE),
    clearMaintenanceState: () => patchState(store, CLEARED_MAINTENANCE_STATE),
    dismissMaintenanceReview: () => patchState(store, { maintenanceReview: null }),
    ensureListLoaded: () => {
      if (store.listStatus() === 'idle' || (!store.hasLoadedList() && store.listStatus() !== 'loading')) {
        store.loadList();
      }
    },
  })),
  withHooks({
    onInit(store, login = inject(Login)) {
      let lastEpoch = login.sessionEpoch();
      store.watchSessionChanges(
        toObservable(login.sessionEpoch).pipe(
          filter(epoch => {
            const changed = epoch !== lastEpoch;
            lastEpoch = epoch;
            return changed;
          }),
        ),
      );
      store.watchConcealedChanges(toObservable(login.sensitiveViewConcealed));
      let lastVerified = login.sessionVerifiedEpoch();
      store.watchSessionVerified(
        toObservable(login.sessionVerifiedEpoch).pipe(
          filter(epoch => {
            const changed = epoch !== lastVerified;
            lastVerified = epoch;
            return changed;
          }),
        ),
      );
    },
    onDestroy(store) {
      store.reset();
    },
  }),
);
