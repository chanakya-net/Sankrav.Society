import type {
  AddCommunityOwnersRequest,
  CommunityDetail,
  CommunityOwnerInput,
  CommunityOwnersPage,
  CommunitySummary,
  CreateCommunityRequest,
} from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { CommunitiesApi, CsrfTokenFetchError } from '../../core/communities-api';
import { Login, type Session } from '../../core/login';
import { CommunitiesStore } from './communities.store';
import {
  fingerprintCreate,
  fingerprintOwners,
  type CreateCommunityFields,
} from './communities.store.model';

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

const OWNERS: readonly CommunityOwnerInput[] = [
  { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '+919876543210', email: null },
  { unitNumber: 'B-204', ownerName: 'Ravi Kumar', mobile: '+919876543211', email: 'ravi@example.com' },
];

const BASE_FIELDS: CreateCommunityFields = {
  name: 'Sri Sai Avenue',
  address: 'Plot 12, Madhapur, Hyderabad',
  stateCode: 'IN-TG',
  pinCode: '500081',
  contactPhone: '+919876543210',
  contactEmail: 'Office@SriSai.org',
};

const httpErr = (status: number, code?: string, fields?: readonly string[]) =>
  throwError(
    () =>
      new HttpErrorResponse({
        status,
        error: code || fields ? { ...(code ? { code } : {}), ...(fields ? { fields } : {}) } : null,
      }),
  );

function setup() {
  const api = {
    list: vi.fn(() => of([] as readonly CommunitySummary[])),
    getDetail: vi.fn(),
    listOwners: vi.fn(() =>
      of({ totalCount: 0, filteredCount: 0, items: [], nextCursor: null } as CommunityOwnersPage),
    ),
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

  return { store: TestBed.inject(CommunitiesStore), api, login, router };
}

it('fingerprints empty vs populated owner batches and sends owners only when non-empty', () => {
  expect(fingerprintCreate(BASE_FIELDS)).toBe(fingerprintCreate({ ...BASE_FIELDS, owners: [] }));
  expect(fingerprintCreate({ ...BASE_FIELDS, owners: OWNERS })).not.toBe(fingerprintCreate(BASE_FIELDS));
  expect(fingerprintOwners(undefined)).toBe('[]');
  expect(fingerprintOwners(OWNERS)).not.toBe('[]');

  const { store, api } = setup();
  const sent: CreateCommunityRequest[] = [];
  api.create.mockImplementation((req: CreateCommunityRequest) => {
    sent.push(req);
    return of(COMM_A);
  });
  api.list.mockReturnValue(of([{ id: COMM_A.id, name: COMM_A.name, roles: COMM_A.roles }]));

  store.createCommunity({ fields: BASE_FIELDS });
  expect('owners' in sent[0]).toBe(false);
  expect(store.notice()).toEqual({ kind: 'created', name: COMM_A.name, ownersCount: 0 });

  store.createCommunity({ fields: { ...BASE_FIELDS, owners: OWNERS } });
  expect(sent[1].owners).toEqual(OWNERS);
  expect(store.notice()).toEqual({ kind: 'created', name: COMM_A.name, ownersCount: 2 });
});

it('tracks ambiguous create timeout, retries same requestId via retryPendingCreate, and allows dismiss', () => {
  const { store, api } = setup();
  const sent: CreateCommunityRequest[] = [];
  api.create.mockImplementation((req: CreateCommunityRequest) => {
    sent.push(req);
    return sent.length === 1 ? httpErr(504) : of(COMM_A);
  });
  api.list.mockReturnValue(of([{ id: COMM_A.id, name: COMM_A.name, roles: COMM_A.roles }]));

  const onError = vi.fn();
  store.createCommunity({ fields: { ...BASE_FIELDS, owners: OWNERS }, onError });
  expect(store.hasAmbiguousCreateRetry()).toBe(true);
  expect(store.createError()).toBe('communities.errors.createAmbiguous');
  expect(onError).toHaveBeenCalledWith({ hasStep1FieldErrors: false, ownerErrors: [] });

  store.retryPendingCreate();
  expect(sent).toHaveLength(2);
  expect(sent[1].requestId).toBe(sent[0].requestId);
  expect(sent[1].owners).toEqual(OWNERS);
  expect(store.hasAmbiguousCreateRetry()).toBe(false);

  api.create.mockReturnValueOnce(httpErr(503));
  store.createCommunity({ fields: BASE_FIELDS });
  expect(store.hasAmbiguousCreateRetry()).toBe(true);
  store.dismissPendingCreate();
  expect(store.pendingCreate()).toBeNull();
  expect(store.createStatus()).toBe('idle');
  store.retryPendingCreate();
  expect(api.create).toHaveBeenCalledTimes(3);
});

it('treats HTTP 408 as ambiguous and preserves ambiguous flag and requestId across subsequent CSRF 403', () => {
  const { store, api } = setup();
  api.list.mockReturnValue(of([{ id: COMM_A.id, name: COMM_A.name, roles: COMM_A.roles }]));

  const createSent: CreateCommunityRequest[] = [];
  api.create.mockImplementation((req: CreateCommunityRequest) => {
    createSent.push(req);
    if (createSent.length === 1) {
      return httpErr(408);
    }
    if (createSent.length === 2) {
      return httpErr(403, 'Community.Csrf');
    }
    return of(COMM_A);
  });

  store.createCommunity({ fields: { ...BASE_FIELDS, owners: OWNERS } });
  expect(store.hasAmbiguousCreateRetry()).toBe(true);

  store.retryPendingCreate();
  expect(createSent[1].requestId).toBe(createSent[0].requestId);
  expect(store.createError()).toBe('communities.errors.antiforgeryAmbiguous');
  expect(store.hasAmbiguousCreateRetry()).toBe(true);

  store.retryPendingCreate();
  expect(createSent[2].requestId).toBe(createSent[0].requestId);
  expect(store.hasAmbiguousCreateRetry()).toBe(false);
  expect(store.pendingCreate()).toBeNull();

  // Same principle for later-entry addOwners
  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  const addSent: AddCommunityOwnersRequest[] = [];
  api.addOwners.mockImplementation((_id: string, req: AddCommunityOwnersRequest) => {
    addSent.push(req);
    if (addSent.length === 1) {
      return httpErr(408);
    }
    if (addSent.length === 2) {
      return httpErr(403, 'Community.Csrf');
    }
    return of(COMM_A);
  });

  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  expect(store.hasAmbiguousAddOwnersRetry()).toBe(true);

  store.retryPendingAddOwners();
  expect(addSent[1].requestId).toBe(addSent[0].requestId);
  expect(store.addOwnersError()).toBe('communities.errors.antiforgeryAmbiguous');
  expect(store.hasAmbiguousAddOwnersRetry()).toBe(true);

  store.retryPendingAddOwners();
  expect(addSent[2].requestId).toBe(addSent[0].requestId);
  expect(store.hasAmbiguousAddOwnersRetry()).toBe(false);
  expect(store.pendingAddOwners()).toBeNull();
});

it('treats malformed 201/200 responses as ambiguous, preserves ambiguous state on CSRF fetch error, and cancels writes on reset', () => {
  const { store, api } = setup();
  api.list.mockReturnValue(of([{ id: COMM_A.id, name: COMM_A.name, roles: COMM_A.roles }]));

  const createSent: CreateCommunityRequest[] = [];
  api.create.mockImplementation((req: CreateCommunityRequest) => {
    createSent.push(req);
    if (createSent.length === 1) {
      return throwError(() => new HttpErrorResponse({ status: 201, error: new SyntaxError('Unexpected token') }));
    }
    if (createSent.length === 2) {
      return throwError(() => new CsrfTokenFetchError(new HttpErrorResponse({ status: 400 })));
    }
    return of(COMM_A);
  });

  store.createCommunity({ fields: BASE_FIELDS });
  expect(store.hasAmbiguousCreateRetry()).toBe(true);
  expect(store.createError()).toBe('communities.errors.createAmbiguous');

  store.retryPendingCreate();
  expect(createSent[1].requestId).toBe(createSent[0].requestId);
  expect(store.hasAmbiguousCreateRetry()).toBe(true);
  expect(store.createError()).toBe('communities.errors.antiforgeryAmbiguous');

  store.retryPendingCreate();
  expect(createSent[2].requestId).toBe(createSent[0].requestId);
  expect(store.pendingCreate()).toBeNull();

  // Delayed create reconcile list is cancelled on reset so exhaustMap accepts the next submission immediately
  const hungList = new Subject<readonly CommunitySummary[]>();
  api.create.mockReturnValueOnce(of(COMM_A)).mockReturnValueOnce(of(COMM_A));
  api.list.mockReturnValueOnce(hungList.asObservable()).mockReturnValue(of([COMM_A]));
  store.createCommunity({ fields: BASE_FIELDS });
  expect(store.createStatus()).toBe('reconciling');
  store.reset();
  store.createCommunity({ fields: BASE_FIELDS });
  expect(store.notice()).toEqual({ kind: 'created', name: COMM_A.name, ownersCount: 0 });
});

it('handles CsrfTokenFetchError on writes, denied refresh still-admin, append dedupe, and stale loadOwners errors', () => {
  const { store, api } = setup();
  api.create.mockReturnValueOnce(throwError(() => new CsrfTokenFetchError(new HttpErrorResponse({ status: 503 }))));
  store.createCommunity({ fields: BASE_FIELDS });
  expect(store.createError()).toBe('communities.errors.antiforgery');

  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  api.addOwners.mockReturnValueOnce(throwError(() => new CsrfTokenFetchError(new HttpErrorResponse({ status: 503 }))));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  expect(store.addOwnersError()).toBe('communities.errors.antiforgery');

  api.addOwners
    .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 200, error: new SyntaxError('bad') })))
    .mockReturnValueOnce(throwError(() => new CsrfTokenFetchError(new HttpErrorResponse({ status: 400 }))));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  expect(store.hasAmbiguousAddOwnersRetry()).toBe(true);
  store.retryPendingAddOwners();
  expect(store.addOwnersError()).toBe('communities.errors.antiforgeryAmbiguous');
  expect(store.hasAmbiguousAddOwnersRetry()).toBe(true);

  api.rename
    .mockReturnValueOnce(throwError(() => new CsrfTokenFetchError(new HttpErrorResponse({ status: 503 }))))
    .mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.renameCommunity({ communityId: COMM_A.id, name: 'Next', version: 1 });
  expect(store.renameError()).toBe('communities.errors.antiforgery');
  store.renameCommunity({ communityId: COMM_A.id, name: 'Next', version: 1 });
  expect(store.renameError()).toBe('communities.errors.renameFailed');

  api.listOwners.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadOwners({ communityId: COMM_A.id });
  expect(store.ownersStatus()).toBe('error');

  api.listOwners.mockReturnValueOnce(
    of({ totalCount: 2, filteredCount: 2, items: [OWNERS[0]], nextCursor: 'A-101' }),
  );
  store.loadOwners({ communityId: COMM_A.id });
  api.listOwners.mockReturnValueOnce(
    of({ totalCount: 2, filteredCount: 2, items: OWNERS, nextCursor: null }),
  );
  store.loadMoreOwners();
  expect(store.owners()).toHaveLength(2);

  const slowErr = new Subject<{
    totalCount: number;
    filteredCount: number;
    items: readonly CommunityOwnerInput[];
    nextCursor: string | null;
  }>();
  api.listOwners.mockReturnValueOnce(slowErr.asObservable());
  store.loadOwners({ communityId: COMM_A.id });
  store.reset();
  slowErr.error(new HttpErrorResponse({ status: 503 }));
  expect(store.ownersError()).toBeNull();

  // Denied refresh 401/404 and rename 409 permission downgrade
  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  api.listOwners.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(httpErr(404));
  store.loadOwners({ communityId: COMM_A.id });
  expect(store.notice()).toEqual({ kind: 'accessChanged' });

  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  api.listOwners.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(httpErr(401));
  store.loadOwners({ communityId: COMM_A.id });
  expect(store.activeDetail()).toBeNull();

  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  api.rename.mockReturnValueOnce(httpErr(409));
  api.getDetail.mockReturnValueOnce(of({ ...COMM_A, roles: ['Owner'], canRename: false }));
  store.renameCommunity({ communityId: COMM_A.id, name: 'Next', version: 1 });
  expect(store.notice()).toEqual({ kind: 'permissionsChanged' });
});

it('adds owners to active community, reuses requestId on retry, and handles 400/409/403/503/401', () => {
  const { store, api, login } = setup();
  api.list.mockReturnValueOnce(of([COMM_A, COMM_B]));
  store.loadList();
  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  expect(store.canManageOwners()).toBe(true);

  const onError = vi.fn();
  api.addOwners.mockReturnValueOnce(httpErr(400, 'Community.InvalidOwners', ['owners[0].mobile']));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS, onError });
  expect(store.addOwnersError()).toBe('communities.errors.ownersValidation');
  expect(store.addOwnersFieldErrors()).toEqual([
    { index: 0, field: 'mobile', messageKey: 'communities.validation.phoneInvalid' },
  ]);
  expect(onError).toHaveBeenCalledTimes(1);
  expect(store.pendingAddOwners()).toBeNull();

  api.addOwners.mockReturnValueOnce(httpErr(409, 'Community.UnitExists', ['owners[0].unitNumber']));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  expect(store.addOwnersError()).toBe('communities.errors.ownersUnitExists');
  expect(store.addOwnersFieldErrors()).toEqual([
    { index: 0, field: 'unitNumber', messageKey: 'communities.validation.ownerUnitExists' },
  ]);

  const sent: AddCommunityOwnersRequest[] = [];
  api.addOwners.mockImplementation((_id: string, req: AddCommunityOwnersRequest) => {
    sent.push(req);
    if (sent.length === 1) {
      return httpErr(403, 'Community.Csrf');
    }
    if (sent.length === 2) {
      return httpErr(503);
    }
    return of(COMM_A);
  });
  const onComplete = vi.fn();
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS, onComplete });
  expect(store.addOwnersError()).toBe('communities.errors.antiforgery');
  expect(store.hasAmbiguousAddOwnersRetry()).toBe(false);

  store.retryPendingAddOwners();
  expect(sent[1].requestId).toBe(sent[0].requestId);
  expect(store.hasAmbiguousAddOwnersRetry()).toBe(true);

  store.retryPendingAddOwners();
  expect(sent[2].requestId).toBe(sent[0].requestId);
  expect(store.notice()).toEqual({ kind: 'ownersAdded', name: COMM_A.name, count: 2 });
  expect(onComplete).toHaveBeenCalledOnce();

  api.addOwners.mockReturnValueOnce(httpErr(503));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  store.dismissPendingAddOwners();
  expect(store.pendingAddOwners()).toBeNull();
  store.retryPendingAddOwners();

  api.addOwners.mockReturnValueOnce(httpErr(401));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  expect(login.expireSession).toHaveBeenCalledOnce();
});

it('handles addOwners 403 permission change, refresh errors, and 404 lost membership', () => {
  const { store, api, router, login } = setup();
  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);

  const onRevokedClose = vi.fn();
  api.addOwners.mockReturnValueOnce(httpErr(403, 'Community.Forbidden'));
  api.getDetail.mockReturnValueOnce(of({ ...COMM_A, roles: ['Owner'], canRename: false }));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS, onComplete: onRevokedClose });
  expect(store.canManageOwners()).toBe(false);
  expect(store.notice()).toEqual({ kind: 'permissionsChanged' });
  expect(onRevokedClose).toHaveBeenCalledOnce();

  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);

  api.addOwners.mockReturnValueOnce(httpErr(403, 'Community.Forbidden'));
  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  expect(store.addOwnersError()).toBe('communities.errors.addOwnersFailed');

  api.addOwners.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(httpErr(503));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  expect(store.canManageOwners()).toBe(false);
  expect(store.detailStatus()).toBe('error');

  api.list.mockReturnValue(of([COMM_B]));
  api.addOwners.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(httpErr(404));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  expect(router.navigate).toHaveBeenCalledWith(['/app/communities'], { replaceUrl: true });

  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  api.addOwners.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(httpErr(401));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  expect(login.expireSession).toHaveBeenCalledOnce();

  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  api.addOwners.mockReturnValueOnce(httpErr(404));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  expect(store.notice()).toEqual({ kind: 'accessChanged' });
});

it('ignores late addOwners results after community switch or reset and invalidates in-flight list', () => {
  const { store, api } = setup();
  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  const slowSuccess = new Subject<CommunityDetail>();
  api.addOwners.mockReturnValueOnce(slowSuccess.asObservable());
  const staleComplete = vi.fn();
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS, onComplete: staleComplete });
  expect(store.isBusyWriting()).toBe(true);

  api.getDetail.mockReturnValueOnce(of(COMM_B));
  store.loadDetail(COMM_B.id);
  slowSuccess.next(COMM_A);
  slowSuccess.complete();
  expect(store.activeDetail()?.id).toBe(COMM_B.id);
  expect(staleComplete).not.toHaveBeenCalled();

  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  const slowErr = new Subject<CommunityDetail>();
  api.addOwners.mockReturnValueOnce(slowErr.asObservable());
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  api.getDetail.mockReturnValueOnce(of(COMM_B));
  store.loadDetail(COMM_B.id);
  slowErr.error(new HttpErrorResponse({ status: 503 }));
  expect(store.addOwnersError()).toBeNull();

  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  const slowRefreshOk = new Subject<CommunityDetail>();
  api.addOwners.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(slowRefreshOk.asObservable());
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  store.reset();
  slowRefreshOk.next(COMM_A);
  slowRefreshOk.complete();
  expect(store.activeDetail()).toBeNull();

  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  const slowRefreshErr = new Subject<CommunityDetail>();
  api.addOwners.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(slowRefreshErr.asObservable());
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  store.reset();
  slowRefreshErr.error(new HttpErrorResponse({ status: 503 }));
  expect(store.addOwnersError()).toBeNull();

  api.getDetail.mockReturnValueOnce(of(COMM_A));
  store.loadDetail(COMM_A.id);
  const slowList = new Subject<readonly CommunitySummary[]>();
  api.list.mockReturnValueOnce(slowList.asObservable());
  store.loadList();
  api.addOwners.mockReturnValueOnce(of(COMM_A));
  store.addOwners({ communityId: COMM_A.id, owners: OWNERS });
  expect(store.listStatus()).toBe('idle');
  slowList.next([{ id: COMM_B.id, name: COMM_B.name, roles: COMM_B.roles }]);
  slowList.complete();
  expect(store.items().find(item => item.id === COMM_A.id)).toBeDefined();
});
