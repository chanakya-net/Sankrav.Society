import { DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map, merge, skip } from 'rxjs';
import { Login } from '../../../core/login';
import { CommunitiesStore } from '../communities.store';
import type { CommunitiesState } from '../communities.store.model';

export interface CommunityPageOptions {
  /** What the page shows of the register: resident rows, or only how many flats there are. */
  readonly register: CommunitiesState['registerView'];
  readonly closeDialogs: () => void;
}

/**
 * Loads the community named by the route and leaves it when the page is destroyed.
 * `closeDialogs` runs whenever the community, session or access changes, so no dialog outlives its permission.
 */
export function connectCommunityPage({ register, closeDialogs }: CommunityPageOptions): { retryDetail(): void } {
  const store = inject(CommunitiesStore);
  const login = inject(Login);
  const route = inject(ActivatedRoute);

  merge(
    toObservable(login.sessionEpoch).pipe(skip(1)),
    toObservable(store.accessGeneration).pipe(skip(1)),
  )
    .pipe(takeUntilDestroyed())
    .subscribe(() => closeDialogs());
  store.showRegisterAs(register);
  store.loadDetail(
    route.paramMap.pipe(
      map(params => {
        closeDialogs();
        return params.get('id');
      }),
    ),
  );
  inject(DestroyRef).onDestroy(() => store.leaveHome());

  return {
    retryDetail: () => {
      const id = route.snapshot.paramMap.get('id');
      if (id) {
        store.loadDetail(id);
      }
    },
  };
}
