import type {
  CommunityDetail,
  CommunityOwnerRecord,
  CommunityOwnersPage,
  CommunitySummary,
  MaintenanceFillResult,
  UnitMaintenance,
} from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { DETAIL_A, DETAIL_B, ID_A, ID_B } from '../../../../tests/support/communities-helpers';
import { CommunitiesApi, CsrfTokenFetchError } from '../../core/communities-api';
import { Login } from '../../core/login';
import { CommunitiesStore } from './communities.store';

const ROWS: readonly CommunityOwnerRecord[] = [
  { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '+919876543210', email: null, monthlyMaintenance: 3500 },
  { unitNumber: 'B-204', ownerName: 'Ravi Kumar', mobile: '+919876543211', email: null, monthlyMaintenance: null },
];
const KEPT: MaintenanceFillResult = { filledCount: 1, keptCount: 1, kept: [{ unitNumber: 'A-101', amount: 3500 }] };

const page = (nextCursor: string | null = null): CommunityOwnersPage => ({
  totalCount: 2,
  filteredCount: 2,
  items: ROWS,
  nextCursor,
});
const failure = (status: number, code?: string) =>
  throwError(() => new HttpErrorResponse({ status, error: code ? { code } : null }));

function setup() {
  const api = {
    list: vi.fn(() => of([] as readonly CommunitySummary[])),
    getDetail: vi.fn((id: string) => of<CommunityDetail>(id === ID_B ? DETAIL_B : DETAIL_A)),
    listOwners: vi.fn(() => of(page())),
    fillMaintenance: vi.fn(() => of(KEPT)),
    setUnitMaintenance: vi.fn((_id: string, body: UnitMaintenance) => of(body)),
  };
  const concealed = signal(false);
  const login = {
    state: signal('authenticated').asReadonly(),
    sessionEpoch: signal(0).asReadonly(),
    sensitiveViewConcealed: concealed.asReadonly(),
    sessionVerifiedEpoch: signal(0).asReadonly(),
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
  const store = TestBed.inject(CommunitiesStore);
  store.loadDetail(ID_A);
  return { store, api, login, router, concealed };
}

it('keeps the fill result for review, reloads the current search and clears it on dismiss or switching', () => {
  const { store, api } = setup();
  store.searchOwners('rao');
  const onComplete = vi.fn();
  store.fillMaintenance({ communityId: ID_A, amount: 2500, onComplete });
  expect(api.fillMaintenance).toHaveBeenCalledWith(ID_A, { amount: 2500 });
  expect(api.listOwners).toHaveBeenLastCalledWith(ID_A, expect.objectContaining({ q: 'rao' }));
  expect(store.maintenanceReview()).toEqual({ ...KEPT, amount: 2500, editedUnits: [] });
  expect(onComplete).toHaveBeenCalledOnce();

  store.dismissMaintenanceReview();
  expect(store.maintenanceReview()).toBeNull();

  store.fillMaintenance({ communityId: ID_A, amount: 2500 });
  store.loadDetail(ID_B);
  expect(store.maintenanceReview()).toBeNull();
});

it('updates one flat in place, marks it reviewed and reloads only when a read could be stale', () => {
  const { store, api } = setup();
  store.fillMaintenance({ communityId: ID_A, amount: 2500 });
  const reads = api.listOwners.mock.calls.length;
  store.setUnitMaintenance({ communityId: ID_A, unitNumber: 'A-101', amount: 4000, previousAmount: 3500 });
  expect(store.owners().map(row => row.monthlyMaintenance)).toEqual([4000, null]);
  expect(store.maintenanceReview()).toBeNull();
  expect(store.notice()).toEqual({ kind: 'maintenanceSaved', unitNumber: 'A-101' });
  expect(api.listOwners).toHaveBeenCalledTimes(reads);

  api.listOwners.mockReturnValueOnce(new Subject<CommunityOwnersPage>());
  store.loadOwners({ communityId: ID_A });
  store.setUnitMaintenance({ communityId: ID_A, unitNumber: 'B-204', amount: 10, previousAmount: null });
  expect(api.listOwners).toHaveBeenCalledTimes(reads + 2);
});

it('explains recoverable failures and re-reads the register when a save is unconfirmed', () => {
  const { store, api } = setup();
  const attempt = () => store.setUnitMaintenance({ communityId: ID_A, unitNumber: 'A-101', amount: 1, previousAmount: 3500 });
  const reads = api.listOwners.mock.calls.length;
  const cases = [
    [failure(400, 'Community.InvalidMaintenance'), 'communities.validation.maintenanceInvalid'],
    [failure(404, 'Community.UnitMissing'), 'communities.errors.maintenanceUnitMissing'],
    [failure(403, 'Community.Csrf'), 'communities.errors.antiforgery'],
    [
      throwError(() => new CsrfTokenFetchError(new HttpErrorResponse({ status: 503 }))),
      'communities.errors.antiforgery',
    ],
    [failure(409), 'communities.errors.maintenanceFailed'],
  ] as const;
  for (const [response, key] of cases) {
    api.setUnitMaintenance.mockReturnValueOnce(response);
    attempt();
    expect(store.maintenanceStatus()).toBe('error');
    expect(store.maintenanceError()).toBe(key);
  }
  expect(api.listOwners).toHaveBeenCalledTimes(reads);

  api.fillMaintenance.mockReturnValueOnce(failure(503));
  store.fillMaintenance({ communityId: ID_A, amount: 1 });
  expect(store.maintenanceError()).toBe('communities.errors.maintenanceUnconfirmed');
  expect(api.listOwners).toHaveBeenCalledTimes(reads + 1);
  store.clearMaintenanceState();
  expect(store.maintenanceError()).toBeNull();
});

it('wipes the register on denied access and recovers, downgrades or leaves as the refresh decides', () => {
  const { store, api, login, router } = setup();
  const onComplete = vi.fn();
  const fill = () => store.fillMaintenance({ communityId: ID_A, amount: 1, onComplete });
  fill();

  const refresh = new Subject<CommunityDetail>();
  api.fillMaintenance.mockReturnValueOnce(failure(403, 'Community.Denied'));
  api.getDetail.mockReturnValueOnce(refresh);
  fill();
  expect(store.owners()).toEqual([]);
  expect(store.maintenanceReview()).toBeNull();
  expect(store.canManageOwners()).toBe(false);
  refresh.next(DETAIL_A);
  expect(store.canManageOwners()).toBe(true);
  expect(store.maintenanceError()).toBe('communities.errors.maintenanceFailed');

  api.fillMaintenance.mockReturnValueOnce(failure(403, 'Community.Denied'));
  api.getDetail.mockReturnValueOnce(of({ ...DETAIL_A, roles: ['Owner'], canRename: false }));
  onComplete.mockClear();
  fill();
  expect(store.notice()).toEqual({ kind: 'permissionsChanged' });
  // The page closes its dialogs on an access change. A completion here would open the review instead.
  expect(onComplete).not.toHaveBeenCalled();

  store.loadDetail(ID_A);
  api.fillMaintenance.mockReturnValueOnce(failure(404, 'Community.Missing'));
  fill();
  expect(router.navigate).toHaveBeenCalledWith(['/app/communities'], { replaceUrl: true });

  store.loadDetail(ID_A);
  api.fillMaintenance.mockReturnValueOnce(failure(401));
  fill();
  expect(login.expireSession).toHaveBeenCalledOnce();
});

it('drops a late result after leaving the community and accepts the next save at once', () => {
  const { store, api } = setup();
  const late = new Subject<MaintenanceFillResult>();
  api.fillMaintenance.mockReturnValueOnce(late);
  store.fillMaintenance({ communityId: ID_A, amount: 1 });
  expect(store.isBusyWriting()).toBe(true);
  store.loadDetail(ID_B);
  late.next(KEPT);
  expect(store.maintenanceReview()).toBeNull();
  expect(store.isBusyWriting()).toBe(false);

  store.loadDetail(ID_A);
  store.fillMaintenance({ communityId: ID_A, amount: 1 });
  expect(store.maintenanceReview()).toMatchObject(KEPT);

  // A denied register read also stops a maintenance save that is still in flight.
  api.fillMaintenance.mockReturnValueOnce(late);
  store.fillMaintenance({ communityId: ID_A, amount: 1 });
  api.listOwners.mockReturnValueOnce(failure(403));
  store.loadOwners({ communityId: ID_A });
  expect(store.maintenanceStatus()).toBe('idle');
});

it('does not request residents while the session is being checked', () => {
  const { store, api, concealed } = setup();
  const fill = new Subject<MaintenanceFillResult>();
  api.fillMaintenance.mockReturnValueOnce(fill);
  store.fillMaintenance({ communityId: ID_A, amount: 2500 });
  const reads = api.listOwners.mock.calls.length;
  concealed.set(true);
  fill.next(KEPT);
  expect(store.maintenanceReview()).toMatchObject(KEPT);
  api.fillMaintenance.mockReturnValueOnce(failure(503));
  store.fillMaintenance({ communityId: ID_A, amount: 2500 });
  expect(api.listOwners).toHaveBeenCalledTimes(reads);
});

it('counts down an edited flat that is neither loaded nor listed any more', () => {
  const { store, api } = setup();
  api.fillMaintenance.mockReturnValueOnce(of({ filledCount: 1, keptCount: 2, kept: [{ unitNumber: 'Z-1', amount: 9 }] }));
  store.fillMaintenance({ communityId: ID_A, amount: 2500 });
  store.setUnitMaintenance({ communityId: ID_A, unitNumber: 'Y-9', amount: 4000, previousAmount: 3500 });
  expect(store.maintenanceReview()).toMatchObject({ keptCount: 1, editedUnits: ['Y-9'] });

  // Editing it again, or editing a flat that the fill set, leaves the count alone.
  store.setUnitMaintenance({ communityId: ID_A, unitNumber: 'Y-9', amount: 4100, previousAmount: 4000 });
  store.setUnitMaintenance({ communityId: ID_A, unitNumber: 'X-1', amount: 10, previousAmount: 2500 });
  expect(store.maintenanceReview()?.keptCount).toBe(1);
});
