import type { CommunityDetail, CommunityOwnerRecord, CommunityOwnersPage, CommunitySummary } from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { DETAIL_A, EMPTY_OWNERS_PAGE, ID_A } from '../../../../tests/support/communities-helpers';
import { CommunitiesApi } from '../../core/communities-api';
import { Login, type Session } from '../../core/login';
import { CommunitiesStore } from './communities.store';

const OWNERS_SAMPLE: readonly CommunityOwnerRecord[] = [
  { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '+919876543210', email: null, monthlyMaintenance: null },
];

const httpErr = (status: number) => throwError(() => new HttpErrorResponse({ status }));

afterEach(() => {
  TestBed.resetTestingModule();
  document.querySelectorAll('.cdk-overlay-container').forEach(el => el.remove());
});

function setupStore() {
  const api = {
    list: vi.fn(() => of([] as readonly CommunitySummary[])),
    getDetail: vi.fn(),
    listOwners: vi.fn(() => of(EMPTY_OWNERS_PAGE)),
    create: vi.fn(),
    addOwners: vi.fn(),
    rename: vi.fn(),
  };
  const stateSignal = signal<Session>('authenticated');
  const epochSignal = signal(0);
  const concealedSignal = signal(false);
  const verifiedSignal = signal(0);
  const login = {
    state: stateSignal.asReadonly(),
    sessionEpoch: epochSignal.asReadonly(),
    sensitiveViewConcealed: concealedSignal.asReadonly(),
    sessionVerifiedEpoch: verifiedSignal.asReadonly(),
    expireSession: vi.fn(() => Promise.resolve()),
    revalidating: () => false,
  };
  const router = { navigate: vi.fn(() => Promise.resolve(true)) };
  TestBed.configureTestingModule({
    providers: [
      CommunitiesStore,
      { provide: CommunitiesApi, useValue: api },
      { provide: Login, useValue: login },
      { provide: Router, useValue: router },
    ],
  });
  return { store: TestBed.inject(CommunitiesStore), api, router };
}

it('clears rename state and unblocks writing when register denial interrupts pending rename (M1)', () => {
  const { store, api } = setupStore();
  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners.mockReturnValueOnce(
    of({
      totalCount: 2,
      filteredCount: 2,
      items: [{ unitNumber: 'ß-1', ownerName: 'Rao', mobile: '+919876543210', email: null, monthlyMaintenance: null }],
      nextCursor: 'ß-1',
    }),
  );
  store.loadDetail(ID_A);

  api.listOwners.mockReturnValueOnce(
    of({
      totalCount: 2,
      filteredCount: 2,
      items: [{ unitNumber: 'SS-1', ownerName: 'Dev', mobile: '+919876543211', email: null, monthlyMaintenance: null }],
      nextCursor: null,
    }),
  );
  store.loadMoreOwners();
  expect(store.owners().map(o => o.unitNumber)).toEqual(['ß-1', 'SS-1']);

  const pendingRefresh = new Subject<CommunityOwnersPage>();
  api.listOwners.mockReturnValueOnce(pendingRefresh.asObservable());
  store.loadOwners({ communityId: ID_A });
  expect(store.ownersNextCursor()).toBeNull();

  const delayedAdd = new Subject<CommunityDetail>();
  api.addOwners.mockReturnValueOnce(delayedAdd.asObservable());
  store.addOwners({ communityId: ID_A, owners: OWNERS_SAMPLE });

  const delayedRename = new Subject<CommunityDetail>();
  api.rename.mockReturnValueOnce(delayedRename.asObservable());
  store.renameCommunity({ communityId: ID_A, name: 'Stale Rename', version: 1 });
  expect(store.isBusyWriting()).toBe(true);

  const pendingDeniedDetail = new Subject<CommunityDetail>();
  api.getDetail.mockReturnValueOnce(pendingDeniedDetail.asObservable());
  pendingRefresh.error(new HttpErrorResponse({ status: 403 }));
  expect(store.canManageOwners()).toBe(false);
  expect(store.renameStatus()).toBe('idle');
  expect(store.addOwnersStatus()).toBe('idle');
  expect(store.isBusyWriting()).toBe(false);
  expect(delayedRename.observed).toBe(false);
  expect(delayedAdd.observed).toBe(false);

  pendingDeniedDetail.next({ ...DETAIL_A, roles: ['Owner'], canRename: false });
  pendingDeniedDetail.complete();
  delayedRename.next({ ...DETAIL_A, name: 'Stale Rename', version: 2 });
  delayedRename.complete();
  delayedAdd.error(new HttpErrorResponse({ status: 503 }));
  expect(store.renameStatus()).toBe('idle');
  expect(store.isBusyWriting()).toBe(false);
  expect(store.canManageOwners()).toBe(false);
  expect(store.activeDetail()?.name).toBe(DETAIL_A.name);
});

it('rejects stale rename conflict detail/error and stale denial detail across downgrade and revisit (M2)', () => {
  const { store, api, router } = setupStore();
  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  const pendingOwners = new Subject<CommunityOwnersPage>();
  api.listOwners.mockReturnValueOnce(pendingOwners.asObservable());
  store.loadDetail(ID_A);

  // Order 1: Rename returns 409 with delayed admin detail GET; register 403 refreshes as Owner first
  const delayedConflictDetail = new Subject<CommunityDetail>();
  api.rename.mockReturnValueOnce(httpErr(409));
  api.getDetail.mockReturnValueOnce(delayedConflictDetail.asObservable());
  store.renameCommunity({ communityId: ID_A, name: 'Attempt', version: 1 });

  api.getDetail.mockReturnValueOnce(of({ ...DETAIL_A, roles: ['Owner'], canRename: false }));
  pendingOwners.error(new HttpErrorResponse({ status: 403 }));
  expect(store.canRename()).toBe(false);
  expect(delayedConflictDetail.observed).toBe(false);

  delayedConflictDetail.next(DETAIL_A);
  delayedConflictDetail.complete();
  expect(store.canRename()).toBe(false);
  expect(store.renameStatus()).toBe('idle');
  expect(store.activeDetail()?.roles).toEqual(['Owner']);

  // Order 2: Denial detail refresh delayed while leaving and returning to the same ID cannot clobber new visit
  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  const ownersVisit1 = new Subject<CommunityOwnersPage>();
  api.listOwners.mockReturnValueOnce(ownersVisit1.asObservable());
  store.loadDetail(ID_A);

  const staleDeniedRefresh = new Subject<CommunityDetail>();
  api.getDetail.mockReturnValueOnce(staleDeniedRefresh.asObservable());
  ownersVisit1.error(new HttpErrorResponse({ status: 403 }));

  // Leave Home and return to the same ID
  store.leaveHome();
  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners.mockReturnValueOnce(
    of({ totalCount: 1, filteredCount: 1, items: OWNERS_SAMPLE, nextCursor: null }),
  );
  store.loadDetail(ID_A);
  expect(store.canManageOwners()).toBe(true);

  staleDeniedRefresh.next({ ...DETAIL_A, roles: ['Owner'], canRename: false });
  staleDeniedRefresh.complete();
  expect(store.canManageOwners()).toBe(true);
  expect(store.owners()).toEqual(OWNERS_SAMPLE);
  expect(router.navigate).not.toHaveBeenCalled();

  // Stale rename conflict refresh error after leaving/returning cannot trigger lost-membership redirect
  const staleConflictErr = new Subject<CommunityDetail>();
  api.rename.mockReturnValueOnce(httpErr(409));
  api.getDetail.mockReturnValueOnce(staleConflictErr.asObservable());
  store.renameCommunity({ communityId: ID_A, name: 'Attempt 2', version: 1 });

  store.leaveHome();
  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners.mockReturnValueOnce(
    of({ totalCount: 1, filteredCount: 1, items: OWNERS_SAMPLE, nextCursor: null }),
  );
  store.loadDetail(ID_A);

  staleConflictErr.error(new HttpErrorResponse({ status: 404 }));
  expect(router.navigate).not.toHaveBeenCalled();
  expect(store.activeId()).toBe(ID_A);
});

it('reloads from page one when another administrator inserts a flat before the cursor during Load more (L3)', () => {
  const { store, api } = setupStore();
  const page1Items: CommunityOwnerRecord[] = Array.from({ length: 25 }, (_, i) => ({
    unitNumber: `A-${101 + i}`,
    ownerName: `Owner ${i + 1}`,
    mobile: `+9198765432${String(i).padStart(2, '0')}`,
    email: null,
    monthlyMaintenance: null,
  }));
  const page2Tail: CommunityOwnerRecord[] = Array.from({ length: 5 }, (_, i) => ({
    unitNumber: `A-${126 + i}`,
    ownerName: `Owner ${26 + i}`,
    mobile: `+9198765433${String(i).padStart(2, '0')}`,
    email: null,
    monthlyMaintenance: null,
  }));
  const refreshedPage1: CommunityOwnerRecord[] = [
    { unitNumber: 'A-100', ownerName: 'Inserted Earlier', mobile: '+919876540000', email: null, monthlyMaintenance: null },
    ...page1Items.slice(0, 24),
  ];

  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners
    .mockReturnValueOnce(
      of({ totalCount: 30, filteredCount: 30, items: page1Items, nextCursor: 'A-125' }),
    )
    .mockReturnValueOnce(
      of({ totalCount: 31, filteredCount: 31, items: page2Tail, nextCursor: null }),
    )
    .mockReturnValueOnce(
      of({ totalCount: 31, filteredCount: 31, items: refreshedPage1, nextCursor: 'A-124' }),
    );

  store.loadDetail(ID_A);
  expect(store.owners()).toHaveLength(25);
  expect(store.ownersFilteredCount()).toBe(30);

  store.loadMoreOwners();
  expect(api.listOwners).toHaveBeenCalledTimes(3);
  expect(store.owners()[0].unitNumber).toBe('A-100');
  expect(store.ownersFilteredCount()).toBe(31);
  expect(store.ownersNextCursor()).toBe('A-124');
});

it('cancels A denial recovery on leave so B addOwners and rename first clicks both succeed (M3)', () => {
  const { store, api } = setupStore();
  const detailB: CommunityDetail = {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Lotus Heights',
    roles: ['Administrator'],
    version: 1,
    canRename: true,
  };

  // 1) addOwners 403 in A with stalled recovery GET -> leave -> open B -> addOwners in B works on first click
  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  store.loadDetail(ID_A);
  const stalledAddRecovery = new Subject<CommunityDetail>();
  api.addOwners.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(stalledAddRecovery.asObservable());
  store.addOwners({ communityId: ID_A, owners: OWNERS_SAMPLE });
  expect(stalledAddRecovery.observed).toBe(true);

  store.leaveHome();
  expect(stalledAddRecovery.observed).toBe(false);
  api.getDetail.mockReturnValueOnce(of(detailB));
  store.loadDetail(detailB.id);

  api.addOwners.mockReturnValueOnce(of(detailB));
  store.addOwners({ communityId: detailB.id, owners: OWNERS_SAMPLE });
  expect(api.addOwners).toHaveBeenCalledTimes(2);
  expect(api.addOwners).toHaveBeenLastCalledWith(detailB.id, expect.objectContaining({ owners: OWNERS_SAMPLE }));

  // 2) rename 403 in A with stalled recovery GET -> open B -> rename in B works on first click
  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  store.loadDetail(ID_A);
  const stalledRenameRecovery = new Subject<CommunityDetail>();
  api.rename.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(stalledRenameRecovery.asObservable());
  store.renameCommunity({ communityId: ID_A, name: 'Denied A', version: 1 });
  expect(stalledRenameRecovery.observed).toBe(true);

  api.getDetail.mockReturnValueOnce(of(detailB));
  store.loadDetail(detailB.id);
  expect(stalledRenameRecovery.observed).toBe(false);

  api.rename.mockReturnValueOnce(of({ ...detailB, name: 'Renamed B', version: 2 }));
  store.renameCommunity({ communityId: detailB.id, name: 'Renamed B', version: 1 });
  expect(api.rename).toHaveBeenCalledTimes(2);
  expect(store.activeDetail()?.name).toBe('Renamed B');
});
