import type { CommunityDetail, CommunitySummary, CreateCommunityRequest } from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { CommunitiesApi } from '../../core/communities-api';
import { Login, type Session } from '../../core/login';
import { CommunitiesStore } from './communities.store';
import type { CreateCommunityFields } from './communities.store.model';

const COMM_A: CommunityDetail = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Sri Sai Avenue',
  roles: ['Administrator'],
  version: 1,
  canRename: true,
};

const COMM_B: CommunityDetail = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Lotus Heights',
  roles: ['Owner'],
  version: 3,
  canRename: false,
};

const CREATE_FIELDS: CreateCommunityFields = {
  name: 'Sri Sai Avenue',
  address: 'Plot 12, Madhapur, Hyderabad',
  stateCode: 'IN-TG',
  pinCode: '500081',
  contactPhone: '+919876543210',
  contactEmail: 'Office@SriSai.org',
};

const httpErr = (status: number, code?: string) =>
  throwError(() => new HttpErrorResponse({ status, error: code ? { code } : null }));

function setup() {
  const api = {
    list: vi.fn(),
    getDetail: vi.fn(),
    listOwners: vi.fn(() => of({ totalCount: 0, filteredCount: 0, items: [], nextCursor: null })),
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
  const router = {
    navigate: vi.fn(() => Promise.resolve(true)),
  };

  TestBed.configureTestingModule({
    providers: [
      CommunitiesStore,
      { provide: CommunitiesApi, useValue: api },
      { provide: Login, useValue: login },
      { provide: Router, useValue: router },
    ],
  });

  const store = TestBed.inject(CommunitiesStore);
  return { store, api, login, router, epochSignal };
}

it('loads lists, distinguishes empty vs outage, and expires session on 401', () => {
  const { store, api, login } = setup();
  api.list.mockReturnValueOnce(httpErr(503));
  store.loadList();
  expect(store.listStatus()).toBe('error');
  expect(store.isEmpty()).toBe(false);

  api.list.mockReturnValueOnce(of([]));
  store.loadList();
  expect(store.listStatus()).toBe('loaded');
  expect(store.isEmpty()).toBe(true);

  api.list.mockReturnValueOnce(httpErr(401));
  store.loadList();
  expect(login.expireSession).toHaveBeenCalledOnce();
});

it('prevents a late list response from overwriting a newer rename or create mutation', () => {
  const { store, api } = setup();
  const slowList = new Subject<readonly CommunitySummary[]>();
  api.list.mockReturnValueOnce(of([{ id: COMM_A.id, name: COMM_A.name, roles: COMM_A.roles }]));
  store.loadList();

  api.list.mockReturnValueOnce(slowList.asObservable());
  store.loadList();

  api.rename.mockReturnValueOnce(of({ ...COMM_A, name: 'Updated Name', version: 2 }));
  store.renameCommunity({ communityId: COMM_A.id, name: 'Updated Name', version: 1 });
  expect(store.items()[0].name).toBe('Updated Name');

  slowList.next([{ id: COMM_A.id, name: 'Stale Name', roles: COMM_A.roles }]);
  slowList.complete();
  expect(store.items()[0].name).toBe('Updated Name');
});

it('cancels reads across A->B->A, normalizes uppercase UUIDs and avoids permanent loader on wrong id', () => {
  const { store, api } = setup();
  const firstA = new Subject<CommunityDetail>();
  const reqB = new Subject<CommunityDetail>();
  const secondA = new Subject<CommunityDetail>();

  api.getDetail
    .mockReturnValueOnce(firstA.asObservable())
    .mockReturnValueOnce(reqB.asObservable())
    .mockReturnValueOnce(secondA.asObservable());

  store.loadDetail(COMM_A.id.toUpperCase());
  expect(store.detailStatus()).toBe('loading');
  expect(store.activeDetail()).toBeNull();

  store.loadDetail(COMM_B.id);
  expect(firstA.observed).toBe(false);
  store.loadDetail(COMM_A.id.toUpperCase());
  expect(reqB.observed).toBe(false);

  firstA.next({ ...COMM_A, name: 'Stale A' });
  expect(store.activeDetail()).toBeNull();

  secondA.next(COMM_A);
  secondA.complete();
  expect(store.detailStatus()).toBe('loaded');
  expect(store.activeDetail()?.name).toBe('Sri Sai Avenue');

  api.getDetail.mockReturnValueOnce(of(COMM_B));
  store.loadDetail(COMM_A.id);
  expect(store.detailStatus()).toBe('error');
  expect(store.activeDetail()).toBeNull();
});

it('handles lost membership (404/403), outage (503), and expiry (401) on detail load', () => {
  const { store, api, router, login } = setup();
  api.list.mockReturnValue(of([COMM_B]));

  api.getDetail.mockReturnValueOnce(httpErr(404));
  store.loadDetail(COMM_A.id);
  expect(store.activeDetail()).toBeNull();
  expect(store.notice()).toEqual({ kind: 'accessChanged' });
  expect(router.navigate).toHaveBeenCalledWith(['/app/communities'], { replaceUrl: true });

  api.getDetail.mockReturnValueOnce(httpErr(503));
  store.loadDetail(COMM_B.id);
  expect(store.detailStatus()).toBe('error');

  api.getDetail.mockReturnValueOnce(httpErr(401));
  store.loadDetail(COMM_B.id);
  expect(login.expireSession).toHaveBeenCalledOnce();
});

it('reuses requestId on uncertain create retry, skips second POST on reconcile retry, and runs onCreated first', () => {
  const { store, api, router } = setup();
  const sentRequests: CreateCommunityRequest[] = [];
  const callOrder: string[] = [];

  api.create.mockImplementation((req: CreateCommunityRequest) => {
    sentRequests.push(req);
    return sentRequests.length === 1 ? httpErr(503) : of(COMM_A);
  });
  api.list
    .mockReturnValueOnce(httpErr(503))
    .mockReturnValueOnce(of([{ id: COMM_A.id, name: COMM_A.name, roles: COMM_A.roles }]));
  router.navigate.mockImplementation(() => {
    callOrder.push('navigate');
    return Promise.resolve(true);
  });

  const onCreated = () => callOrder.push('onCreated');

  store.createCommunity({ fields: CREATE_FIELDS, onCreated });
  expect(store.createStatus()).toBe('error');
  expect(store.pendingCreate()?.requestId).toBe(sentRequests[0].requestId);

  store.createCommunity({ fields: CREATE_FIELDS, onCreated });
  expect(sentRequests).toHaveLength(2);
  expect(sentRequests[1].requestId).toBe(sentRequests[0].requestId);
  expect(store.needsCreateReconcileRetry()).toBe(true);
  expect(callOrder).toEqual([]);

  store.createCommunity({ fields: CREATE_FIELDS, onCreated });
  expect(sentRequests).toHaveLength(2);
  expect(callOrder).toEqual(['onCreated', 'navigate']);
  expect(store.createStatus()).toBe('idle');
  expect(store.pendingCreate()).toBeNull();
  expect(router.navigate).toHaveBeenCalledWith(['/app/communities', COMM_A.id]);
});

it('clears pendingCreate on 400/409, keeps it on Community.Csrf, and ignores duplicate submits', () => {
  const { store, api, login } = setup();
  const pending = new Subject<CommunityDetail>();
  api.create.mockReturnValueOnce(pending.asObservable());

  store.createCommunity({ fields: CREATE_FIELDS });
  store.createCommunity({ fields: CREATE_FIELDS });
  expect(api.create).toHaveBeenCalledTimes(1);

  pending.error(new HttpErrorResponse({ status: 400 }));
  expect(store.pendingCreate()).toBeNull();
  expect(store.createError()).toBe('communities.errors.createValidation');

  api.create.mockReturnValueOnce(httpErr(403, 'Community.Csrf'));
  store.createCommunity({ fields: CREATE_FIELDS });
  expect(store.createError()).toBe('communities.errors.antiforgery');
  expect(store.pendingCreate()).not.toBeNull();

  api.create.mockReturnValueOnce(httpErr(409));
  store.createCommunity({ fields: CREATE_FIELDS });
  expect(store.pendingCreate()).toBeNull();
  expect(store.createError()).toBe('communities.errors.createConflict');

  api.create.mockReturnValueOnce(httpErr(401));
  store.createCommunity({ fields: CREATE_FIELDS });
  expect(login.expireSession).toHaveBeenCalledOnce();
});

it('binds rename to original ID and handles 409, 403, Community.Csrf, 404, and 401', () => {
  const { store, api, router, login } = setup();
  api.list.mockReturnValue(of([COMM_A, COMM_B]));
  store.loadList();
  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);

  api.rename.mockReturnValueOnce(httpErr(409));
  api.getDetail.mockReturnValueOnce(of({ ...COMM_A, name: 'Server Name', version: 2 }));
  store.renameCommunity({ communityId: COMM_A.id, name: 'My Name', version: 1 });
  expect(store.renameStatus()).toBe('conflict');
  expect(store.renameConflict()?.latestName).toBe('Server Name');
  expect(store.renameConflict()?.latestVersion).toBe(2);

  api.rename.mockReturnValueOnce(httpErr(403, 'Community.Csrf'));
  store.renameCommunity({ communityId: COMM_A.id, name: 'My Name', version: 2 });
  expect(store.renameError()).toBe('communities.errors.antiforgery');

  const closed = vi.fn();
  api.rename.mockReturnValueOnce(httpErr(403, 'Community.Forbidden'));
  api.getDetail.mockReturnValueOnce(of({ ...COMM_A, roles: ['Owner'], canRename: false, version: 3 }));
  store.renameCommunity({ communityId: COMM_A.id, name: 'My Name', version: 2, onComplete: closed });
  expect(store.canRename()).toBe(false);
  expect(store.notice()).toEqual({ kind: 'permissionsChanged' });
  expect(closed).toHaveBeenCalledOnce();

  const slowRename = new Subject<CommunityDetail>();
  api.rename.mockReturnValueOnce(slowRename.asObservable());
  store.renameCommunity({ communityId: COMM_A.id, name: 'Renamed A', version: 3 });
  api.getDetail.mockReturnValueOnce(of(COMM_B));
  store.loadDetail(COMM_B.id);
  slowRename.next({ ...COMM_A, name: 'Renamed A', version: 4 });
  slowRename.complete();
  expect(store.activeDetail()?.id).toBe(COMM_B.id);
  expect(store.items().find(item => item.id === COMM_A.id)?.name).toBe('Renamed A');

  api.rename.mockReturnValueOnce(httpErr(404));
  store.renameCommunity({ communityId: COMM_A.id, name: 'Gone', version: 4 });
  expect(router.navigate).toHaveBeenCalledWith(['/app/communities'], { replaceUrl: true });

  api.rename.mockReturnValueOnce(httpErr(401));
  store.renameCommunity({ communityId: COMM_A.id, name: 'Expired', version: 4 });
  expect(login.expireSession).toHaveBeenCalledOnce();
});

it('handles rename refresh errors and resets cleanly on session or account changes', () => {
  const { store, api, login, router, epochSignal } = setup();
  api.list.mockReturnValue(of([COMM_A, { ...COMM_A, id: COMM_B.id }]));
  store.loadList();
  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  expect(store.activeReference()).toBe('11111111');

  api.rename.mockReturnValueOnce(httpErr(409));
  api.getDetail.mockReturnValueOnce(httpErr(503));
  store.renameCommunity({ communityId: COMM_A.id, name: 'X', version: 1 });
  expect(store.renameError()).toBe('communities.errors.renameConflictReloadFailed');

  api.rename.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.renameCommunity({ communityId: COMM_A.id, name: 'X', version: 1 });
  expect(store.renameError()).toBe('communities.errors.renameFailed');

  api.rename.mockReturnValueOnce(httpErr(409));
  api.getDetail.mockReturnValueOnce(httpErr(404));
  store.renameCommunity({ communityId: COMM_A.id, name: 'X', version: 1 });
  expect(router.navigate).toHaveBeenCalledWith(['/app/communities'], { replaceUrl: true });

  api.rename.mockReturnValueOnce(httpErr(409));
  api.getDetail.mockReturnValueOnce(httpErr(401));
  store.renameCommunity({ communityId: COMM_A.id, name: 'X', version: 1 });
  expect(login.expireSession).toHaveBeenCalledOnce();

  const pendingDetail = new Subject<CommunityDetail>();
  api.getDetail.mockReturnValueOnce(pendingDetail.asObservable());
  store.loadDetail(COMM_A.id);
  epochSignal.update(n => n + 1);
  TestBed.tick();
  expect(store.activeDetail()).toBeNull();
  expect(store.items()).toEqual([]);
  expect(pendingDetail.observed).toBe(false);
});

it('resets invalidated in-flight list status on rename, conflict and detail refresh so switcher reloads all', () => {
  const { store, api } = setup();

  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  const delayedList1 = new Subject<readonly CommunitySummary[]>();
  api.list.mockReturnValueOnce(delayedList1.asObservable());
  store.ensureListLoaded();
  expect(store.listStatus()).toBe('loading');

  api.rename.mockReturnValueOnce(of({ ...COMM_A, name: 'Sri Sai Renamed', version: 2 }));
  store.renameCommunity({ communityId: COMM_A.id, name: 'Sri Sai Renamed', version: 1 });
  expect(store.listStatus()).toBe('idle');

  delayedList1.next([
    { id: COMM_A.id, name: COMM_A.name, roles: COMM_A.roles },
    { id: COMM_B.id, name: COMM_B.name, roles: COMM_B.roles },
  ]);
  delayedList1.complete();
  expect(store.listStatus()).toBe('idle');

  api.list.mockReturnValueOnce(
    of([
      { id: COMM_A.id, name: 'Sri Sai Renamed', roles: COMM_A.roles },
      { id: COMM_B.id, name: COMM_B.name, roles: COMM_B.roles },
    ]),
  );
  store.ensureListLoaded();
  expect(store.listStatus()).toBe('loaded');
  expect(store.items()).toHaveLength(2);
  expect(store.items().find(item => item.id === COMM_B.id)).toBeDefined();

  const delayedList2 = new Subject<readonly CommunitySummary[]>();
  api.list.mockReturnValueOnce(delayedList2.asObservable());
  store.loadList();
  api.rename.mockReturnValueOnce(httpErr(409));
  api.getDetail.mockReturnValueOnce(of({ ...COMM_A, name: 'Server Latest', version: 3 }));
  store.renameCommunity({ communityId: COMM_A.id, name: 'Attempt', version: 2 });
  expect(store.listStatus()).toBe('idle');
  delayedList2.next([{ id: COMM_A.id, name: 'Old', roles: COMM_A.roles }]);
  delayedList2.complete();
  expect(store.items().find(item => item.id === COMM_A.id)?.name).toBe('Server Latest');

  const delayedList3 = new Subject<readonly CommunitySummary[]>();
  api.list.mockReturnValueOnce(delayedList3.asObservable());
  store.loadList();
  api.getDetail.mockReturnValueOnce(of({ ...COMM_A, name: 'Detail Latest', version: 4 }));
  store.loadDetail(COMM_A.id);
  expect(store.listStatus()).toBe('idle');
  delayedList3.next([{ id: COMM_A.id, name: 'Stale', roles: COMM_A.roles }]);
  delayedList3.complete();
  expect(store.items().find(item => item.id === COMM_A.id)?.name).toBe('Detail Latest');
});

it('ignores late responses and errors across all operations after store reset and expires on reconcile 401', () => {
  const { store, api } = setup();
  const listSubj = new Subject<readonly CommunitySummary[]>();
  const detailSubj = new Subject<CommunityDetail>();
  const createSubj = new Subject<CommunityDetail>();
  const renameSubj = new Subject<CommunityDetail>();

  api.list.mockReturnValueOnce(listSubj.asObservable());
  store.loadList();
  api.getDetail.mockReturnValueOnce(detailSubj.asObservable());
  store.loadDetail(COMM_A.id);
  api.create.mockReturnValueOnce(createSubj.asObservable());
  store.createCommunity({ fields: CREATE_FIELDS });
  api.rename.mockReturnValueOnce(renameSubj.asObservable());
  store.renameCommunity({ communityId: COMM_A.id, name: 'Late', version: 1 });

  store.reset();

  // Late emissions and errors after reset must be completely ignored
  listSubj.next([{ id: COMM_A.id, name: 'Late', roles: ['Administrator'] }]);
  listSubj.complete();
  detailSubj.next(COMM_A);
  detailSubj.complete();
  createSubj.next(COMM_A);
  createSubj.complete();
  renameSubj.next(COMM_A);
  renameSubj.complete();
  expect(store.items()).toEqual([]);
  expect(store.activeDetail()).toBeNull();

  // Late errors after reset are also ignored
  const errList = new Subject<readonly CommunitySummary[]>();
  const errDetail = new Subject<CommunityDetail>();
  const errCreate = new Subject<CommunityDetail>();
  const errRename = new Subject<CommunityDetail>();
  api.list.mockReturnValueOnce(errList.asObservable());
  store.loadList();
  api.getDetail.mockReturnValueOnce(errDetail.asObservable());
  store.loadDetail(COMM_A.id);
  api.create.mockReturnValueOnce(errCreate.asObservable());
  store.createCommunity({ fields: CREATE_FIELDS });
  api.rename.mockReturnValueOnce(errRename.asObservable());
  store.renameCommunity({ communityId: COMM_A.id, name: 'Late', version: 1 });
  store.reset();
  errList.error(new HttpErrorResponse({ status: 503 }));
  errDetail.error(new HttpErrorResponse({ status: 503 }));
  errCreate.error(new HttpErrorResponse({ status: 503 }));
  errRename.error(new HttpErrorResponse({ status: 503 }));
  expect(store.listError()).toBeNull();
  expect(store.detailError()).toBeNull();
  expect(store.createError()).toBeNull();
  expect(store.renameError()).toBeNull();
});

it('ignores late reconcile and rename-conflict responses after reset and expires on reconcile 401', () => {
  const { store, api, login } = setup();
  const lateReconcileList = new Subject<readonly CommunitySummary[]>();
  api.create.mockReturnValueOnce(of(COMM_A));
  api.list.mockReturnValueOnce(lateReconcileList.asObservable());
  store.createCommunity({ fields: CREATE_FIELDS });
  store.reset();
  lateReconcileList.next([{ id: COMM_A.id, name: COMM_A.name, roles: COMM_A.roles }]);
  lateReconcileList.complete();
  expect(store.items()).toEqual([]);

  const lateReconcileErr = new Subject<readonly CommunitySummary[]>();
  api.create.mockReturnValueOnce(of(COMM_A));
  api.list.mockReturnValueOnce(lateReconcileErr.asObservable());
  store.createCommunity({ fields: CREATE_FIELDS });
  store.reset();
  lateReconcileErr.error(new HttpErrorResponse({ status: 503 }));
  expect(store.createError()).toBeNull();

  const lateConflictDetail = new Subject<CommunityDetail>();
  api.rename.mockReturnValueOnce(httpErr(409));
  api.getDetail.mockReturnValueOnce(lateConflictDetail.asObservable());
  store.renameCommunity({ communityId: COMM_A.id, name: 'X', version: 1 });
  store.reset();
  lateConflictDetail.next(COMM_A);
  lateConflictDetail.complete();
  expect(store.renameConflict()).toBeNull();

  const lateConflictErr = new Subject<CommunityDetail>();
  api.rename.mockReturnValueOnce(httpErr(409));
  api.getDetail.mockReturnValueOnce(lateConflictErr.asObservable());
  store.renameCommunity({ communityId: COMM_A.id, name: 'X', version: 1 });
  store.reset();
  lateConflictErr.error(new HttpErrorResponse({ status: 503 }));
  expect(store.renameError()).toBeNull();

  // Reconcile 401 expires session
  api.create.mockReturnValueOnce(of(COMM_A));
  api.list.mockReturnValueOnce(httpErr(401));
  store.createCommunity({ fields: CREATE_FIELDS });
  expect(login.expireSession).toHaveBeenCalledOnce();
});
