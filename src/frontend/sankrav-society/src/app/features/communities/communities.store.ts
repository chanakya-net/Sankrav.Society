import { computed, inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { getState, patchState, signalStore, withComputed, withHooks, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, exhaustMap, filter, pipe, switchMap, tap } from 'rxjs';
import { CommunitiesApi } from '../../core/communities-api';
import { Login } from '../../core/login';
import { findDuplicateNameKeys, normalizeNameKey, shortCommunityRef } from './communities.errors';
import {
  INITIAL_COMMUNITIES_STATE,
  type CommunitiesState,
  type CreateCommunitySubmission,
  type RenameCommunityPayload,
} from './communities.store.model';
import {
  applyLostMembership,
  runCreateCommunity,
  runLoadDetail,
  runLoadList,
  runRenameCommunity,
  type CommunitiesStoreRuntime,
} from './communities.store.ops';

export const CommunitiesStore = signalStore(
  withState<CommunitiesState>(INITIAL_COMMUNITIES_STATE),
  withComputed(store => {
    const duplicateNames = computed(() => findDuplicateNameKeys(store.items()));
    return {
      duplicateNames,
      count: computed(() => store.items().length),
      isEmpty: computed(() => store.hasLoadedList() && store.listStatus() === 'loaded' && store.items().length === 0),
      canRename: computed(() => store.activeDetail()?.canRename === true),
      isBusyWriting: computed(
        () =>
          store.createStatus() === 'submitting' ||
          store.createStatus() === 'reconciling' ||
          store.renameStatus() === 'submitting',
      ),
      needsCreateReconcileRetry: computed(
        () => store.createStatus() === 'error' && store.pendingCreate()?.createdCommunityId != null,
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
    const resetState = () => {
      skipNextListRefresh = false;
      patchState(store, { ...INITIAL_COMMUNITIES_STATE, sessionEpoch: store.sessionEpoch() + 1 });
    };
    const runtime: CommunitiesStoreRuntime = {
      getState: () => getState(store),
      patch: partial => patchState(store, partial),
      api,
      login,
      router,
      reset: resetState,
      handleExpired: () => {
        reset();
        void login.expireSession();
      },
      handleLostMembership: epoch => applyLostMembership(runtime, epoch, () => loadList()),
      markSkipNextListRefresh: () => {
        skipNextListRefresh = true;
      },
    };
    const loadList = rxMethod<boolean | void>(
      pipe(switchMap(active => (active === false ? EMPTY : runLoadList(runtime)))),
    );
    const loadDetail = rxMethod<string | null>(pipe(switchMap(id => runLoadDetail(runtime, id))));
    const createCommunity = rxMethod<CreateCommunitySubmission>(
      pipe(exhaustMap(submission => runCreateCommunity(runtime, submission))),
    );
    const renameCommunity = rxMethod<RenameCommunityPayload>(
      pipe(exhaustMap(payload => runRenameCommunity(runtime, payload))),
    );
    const reset = () => {
      loadList(false);
      loadDetail(null);
      resetState();
    };
    const watchSessionChanges = rxMethod<number>(pipe(tap(() => reset())));

    return {
      reset,
      loadList,
      loadDetail,
      createCommunity,
      renameCommunity,
      watchSessionChanges,
      clearNotice: () => patchState(store, { notice: null }),
      clearCreateState: () =>
        patchState(store, { createStatus: 'idle', createError: null, createFieldErrors: {}, pendingCreate: null }),
      clearRenameState: () =>
        patchState(store, { renameStatus: 'idle', renameError: null, renameConflict: null, renameTargetId: null }),
      markSkipNextListRefresh: () => {
        skipNextListRefresh = true;
      },
      consumeSkipNextListRefresh: (): boolean => {
        if (!skipNextListRefresh) {
          return false;
        }
        skipNextListRefresh = false;
        return true;
      },
      ensureListLoaded: () => {
        if (store.listStatus() === 'idle' || (!store.hasLoadedList() && store.listStatus() !== 'loading')) {
          loadList();
        }
      },
    };
  }),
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
    },
    onDestroy(store) {
      store.reset();
    },
  }),
);
