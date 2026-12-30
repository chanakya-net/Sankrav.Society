import type { CommunityDetail, CommunityOwnerRecord, CommunityOwnersPage } from '@sankrav.society/api';
import { HttpErrorResponse, type HttpParams } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import {
  DETAIL_A,
  DETAIL_B,
  EMPTY_OWNERS_PAGE,
  ID_A,
  ID_B,
  fillOwnerRowInputs,
  findButton,
  setField,
  setupCommunitiesTest,
} from '../../../../tests/support/communities-helpers';
import { CommunitiesApi } from '../../core/communities-api';
import { Login, type Session } from '../../core/login';
import { CommunitiesStore } from './communities.store';
import { formatOwnerMobile } from './home/community-owners-register.component';

const OWNERS_SAMPLE: readonly CommunityOwnerRecord[] = [
  { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '+919876543210', email: null, monthlyMaintenance: null },
  { unitNumber: 'B-204', ownerName: 'Ravi Kumar', mobile: '+919876543211', email: 'ravi@example.com', monthlyMaintenance: null },
];

const pageOf = (
  items: readonly CommunityOwnerRecord[],
  totalCount = items.length,
  filteredCount = totalCount,
  nextCursor: string | null = null,
): CommunityOwnersPage => ({ totalCount, filteredCount, items, nextCursor });

const httpErr = (status: number) => throwError(() => new HttpErrorResponse({ status }));

afterEach(() => {
  TestBed.resetTestingModule();
  document.querySelectorAll('.cdk-overlay-container').forEach(el => el.remove());
});

function setupStore() {
  const api = {
    list: vi.fn(() => of([] as readonly { id: string; name: string; roles: readonly string[] }[])),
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
  return { store: TestBed.inject(CommunitiesStore), api, login, router };
}

it('formats Indian mobiles cleanly and preserves non-matching formats', () => {
  expect(formatOwnerMobile('+919876543210')).toBe('+91 98765 43210');
  expect(formatOwnerMobile('9876543210')).toBe('9876543210');
});

it('loads paged owners for admin, skips non-admin, reloads after addOwners, and ignores stale results', () => {
  const { store, api } = setupStore();
  api.getDetail.mockReturnValueOnce(of(DETAIL_B));
  store.loadDetail(ID_B);
  expect(api.listOwners).not.toHaveBeenCalled();

  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners.mockReturnValueOnce(of(pageOf(OWNERS_SAMPLE)));
  store.loadDetail(ID_A);
  expect(store.ownersCount()).toBe(2);
  expect(store.ownersStatus()).toBe('loaded');

  const slowOwners = new Subject<CommunityOwnersPage>();
  api.listOwners.mockReturnValueOnce(slowOwners.asObservable());
  store.loadOwners({ communityId: ID_A });
  expect(store.owners()).toEqual(OWNERS_SAMPLE);

  api.getDetail.mockReturnValueOnce(of(DETAIL_B));
  store.loadDetail(ID_B);
  expect(store.owners()).toEqual([]);
  slowOwners.next(pageOf(OWNERS_SAMPLE));
  slowOwners.complete();
  expect(store.owners()).toEqual([]);

  store.loadOwners({ communityId: ID_A });
  store.loadOwners(null);
  expect(store.ownersStatus()).toBe('idle');

  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners.mockReturnValueOnce(of(pageOf([OWNERS_SAMPLE[0]])));
  store.loadDetail(ID_A);
  expect(store.ownersCount()).toBe(1);

  api.addOwners.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners.mockReturnValueOnce(of(pageOf(OWNERS_SAMPLE)));
  store.addOwners({ communityId: ID_A, owners: [OWNERS_SAMPLE[1]] });
  expect(store.ownersCount()).toBe(2);
});

it('wipes cached contacts immediately and suspends privileged UI on 403 across loadOwners, addOwners, and rename', () => {
  const { store, api, login, router } = setupStore();

  // 1) loadOwners 403 -> immediate wipe + suspend while detail GET is pending or fails with 503
  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners.mockReturnValueOnce(of(pageOf(OWNERS_SAMPLE)));
  store.loadDetail(ID_A);
  expect(store.owners()).toEqual(OWNERS_SAMPLE);

  const pendingRefresh = new Subject<CommunityDetail>();
  api.listOwners.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(pendingRefresh.asObservable());
  store.loadOwners({ communityId: ID_A });
  expect(store.owners()).toEqual([]);
  expect(store.canManageOwners()).toBe(false);
  expect(store.canRename()).toBe(false);

  pendingRefresh.error(new HttpErrorResponse({ status: 503 }));
  expect(store.owners()).toEqual([]);
  expect(store.canManageOwners()).toBe(false);
  expect(store.detailStatus()).toBe('error');

  // 2) addOwners 403 with delayed pre-denial listOwners -> wipes immediately, ignores late pre-denial rows
  const preDenialOwners = new Subject<CommunityOwnersPage>();
  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners.mockReturnValueOnce(preDenialOwners.asObservable());
  store.loadDetail(ID_A);

  const delayedDetail = new Subject<CommunityDetail>();
  api.addOwners.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(delayedDetail.asObservable());
  store.addOwners({ communityId: ID_A, owners: [OWNERS_SAMPLE[0]] });
  expect(store.owners()).toEqual([]);
  expect(store.canManageOwners()).toBe(false);

  preDenialOwners.next(pageOf(OWNERS_SAMPLE));
  preDenialOwners.complete();
  expect(store.owners()).toEqual([]);

  delayedDetail.next({ ...DETAIL_A, roles: ['Owner'], canRename: false });
  delayedDetail.complete();
  expect(store.canManageOwners()).toBe(false);
  expect(store.notice()).toEqual({ kind: 'permissionsChanged' });

  // 3) rename 403 -> immediate wipe + suspend until authorized detail restores
  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners.mockReturnValueOnce(of(pageOf(OWNERS_SAMPLE)));
  store.loadDetail(ID_A);
  expect(store.owners()).toEqual(OWNERS_SAMPLE);

  api.rename.mockReturnValueOnce(httpErr(403));
  api.getDetail.mockReturnValueOnce(httpErr(503));
  store.renameCommunity({ communityId: ID_A, name: 'Renamed', version: 1 });
  expect(store.owners()).toEqual([]);
  expect(store.canManageOwners()).toBe(false);
  expect(store.detailStatus()).toBe('error');

  // 401 and 404 on loadOwners
  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners.mockReturnValueOnce(httpErr(401));
  store.loadDetail(ID_A);
  expect(login.expireSession).toHaveBeenCalledTimes(1);

  api.getDetail.mockReturnValueOnce(of(DETAIL_A));
  api.listOwners.mockReturnValueOnce(httpErr(404));
  store.loadDetail(ID_A);
  expect(router.navigate).toHaveBeenCalledWith(['/app/communities'], { replaceUrl: true });
});

it('cancels pending detail and owners reads when leaving Home for New so late 404 cannot redirect', async () => {
  const pendingOwners = new Subject<CommunityOwnersPage>();
  const { harness, router } = await setupCommunitiesTest({
    listOwners: vi.fn(() => pendingOwners.asObservable()),
  });

  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await harness.fixture.whenStable();
  harness.detectChanges();

  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(router.url).toBe('/app/communities/new');

  // Late 404 or 200 on the cancelled owners stream must not redirect away from /new or retain PII
  pendingOwners.error(new HttpErrorResponse({ status: 404 }));
  await harness.fixture.whenStable();
  expect(router.url).toBe('/app/communities/new');
});

it('renders empty, loading, error/retry, and post-save reload on Community Home', async () => {
  const pendingOwners = new Subject<CommunityOwnersPage>();
  let storedOwners: readonly CommunityOwnerRecord[] = [];
  const listOwnersMock = vi
    .fn()
    .mockReturnValueOnce(pendingOwners.asObservable())
    .mockReturnValueOnce(of(EMPTY_OWNERS_PAGE))
    .mockImplementation(() => of(pageOf(storedOwners)));

  const addOwnersMock = vi.fn(() => {
    storedOwners = [OWNERS_SAMPLE[0]];
    return of(DETAIL_A);
  });

  const { harness } = await setupCommunitiesTest({
    listOwners: listOwnersMock,
    addOwners: addOwnersMock,
  });

  await harness.navigateByUrl(`/app/communities/${ID_B}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  expect(root.textContent).not.toContain('Registered flats');

  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  harness.detectChanges();
  expect(root.textContent).toContain('Loading registered flats...');

  pendingOwners.error(new HttpErrorResponse({ status: 503 }));
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.textContent).toContain('Couldn’t load registered flats');

  findButton(root, 'Retry')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.textContent).toContain('No flats added yet');

  root.querySelector<HTMLAnchorElement>('.register-empty a')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(root.querySelector('.summary-dl')?.textContent).toContain('0 flats added yet');
  });
  findButton(root, 'Add owners')?.click();
  await vi.waitFor(() => expect(document.querySelector('#add-community-owners-form')).not.toBeNull());
  harness.detectChanges();
  const form = document.querySelector<HTMLElement>('#add-community-owners-form') as HTMLElement;
  fillOwnerRowInputs(form, 0, { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '9876543210' });
  document.querySelector<HTMLButtonElement>('button[form="add-community-owners-form"]')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('#add-community-owners-form')).toBeNull();
  });
  expect(root.querySelector('.summary-dl')?.textContent).toContain('1 flat');

  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.textContent).toContain('Ananya Rao');
  expect(root.textContent).toContain('+91 98765 43210');
  expect(root.textContent).toContain('Not provided');
});

function createPagedOwnersMock(allOwners: readonly CommunityOwnerRecord[], shouldFail: () => boolean) {
  return vi.fn((_id: string, params?: HttpParams) => {
    if (shouldFail()) {
      return httpErr(503);
    }
    const q = (params?.get('q') ?? '').trim().toLowerCase();
    const after = params?.get('after');
    const filtered = q
      ? allOwners.filter(
          o =>
            o.unitNumber.toLowerCase().includes(q) ||
            o.ownerName.toLowerCase().includes(q) ||
            o.mobile.includes(q.replace(/[\s-]/g, '')) ||
            (o.email?.toLowerCase().includes(q) ?? false),
        )
      : allOwners;
    const startIdx = after ? filtered.findIndex(o => o.unitNumber.toUpperCase() > after) : 0;
    const slice = startIdx < 0 ? [] : filtered.slice(startIdx, startIdx + 25);
    const hasMore = startIdx >= 0 && startIdx + 25 < filtered.length;
    return of(
      pageOf(
        slice,
        allOwners.length,
        filtered.length,
        hasMore ? slice[slice.length - 1].unitNumber.toUpperCase() : null,
      ),
    );
  });
}

it('loads keyset pages with Load more and shows inline refresh error', async () => {
  const manyOwners: CommunityOwnerRecord[] = Array.from({ length: 28 }, (_, index) => ({
    unitNumber: `A-${101 + index}`,
    ownerName: index === 0 ? 'Ananya Rao' : `Resident ${index + 1}`,
    mobile: `+9198765432${String(index).padStart(2, '0')}`,
    email: index === 0 ? null : `resident${index + 1}@example.com`,
    monthlyMaintenance: null,
  }));

  let failNextReload = false;
  const listOwnersMock = createPagedOwnersMock(manyOwners, () => {
    if (!failNextReload) {
      return false;
    }
    failNextReload = false;
    return true;
  });

  const { harness } = await setupCommunitiesTest({ listOwners: listOwnersMock });
  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  expect(root.textContent).toContain('28 flats');
  expect(root.querySelectorAll('tr.register-row')).toHaveLength(25);

  findButton(root, 'Load more (3 remaining)')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.querySelectorAll('tr.register-row')).toHaveLength(28);

  failNextReload = true;
  findButton(root, 'Set same amount for all')?.click();
  await vi.waitFor(() => expect(document.querySelector('#fill-maintenance-form')).not.toBeNull());
  harness.detectChanges();
  setField(document, '#fill-maintenance-amount', '2500');
  document.querySelector<HTMLButtonElement>('button[form="fill-maintenance-form"]')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(root.querySelector('.register-refresh-error')).not.toBeNull();
  });

  const refreshError = root.querySelector('.register-refresh-error') as HTMLElement;
  findButton(refreshError, 'Retry')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.querySelector('.register-refresh-error')).toBeNull();
});

it('debounces search, allows Rao -> empty -> Rao within 200ms, and emits once on clear-and-wait (L2)', async () => {
  const manyOwners: CommunityOwnerRecord[] = Array.from({ length: 28 }, (_, index) => ({
    unitNumber: `A-${101 + index}`,
    ownerName: index === 0 ? 'Ananya Rao' : `Resident ${index + 1}`,
    mobile: `+9198765432${String(index).padStart(2, '0')}`,
    email: null,
    monthlyMaintenance: null,
  }));
  const listOwnersMock = createPagedOwnersMock(manyOwners, () => false);
  const { harness } = await setupCommunitiesTest({ listOwners: listOwnersMock });
  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  const search = root.querySelector<HTMLInputElement>('.register-search__input') as HTMLInputElement;
  const baseCalls = listOwnersMock.mock.calls.length;
  search.value = 'Rao';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(root.querySelectorAll('tr.register-row')).toHaveLength(1);
  });
  expect(listOwnersMock).toHaveBeenCalledTimes(baseCalls + 1);
  expect(root.textContent).toContain('Ananya Rao');

  search.value = '';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  expect(listOwnersMock).toHaveBeenCalledTimes(baseCalls + 2);
  search.value = 'Rao';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.waitFor(() => expect(listOwnersMock).toHaveBeenCalledTimes(baseCalls + 3));

  search.value = '';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 260));
  harness.detectChanges();
  expect(listOwnersMock).toHaveBeenCalledTimes(baseCalls + 4);
  expect(root.querySelectorAll('tr.register-row')).toHaveLength(25);

  search.value = 'Z-999';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(root.textContent).toContain('No flats match “Z-999”.');
  });
});

it('keeps dirty Add owners dialog open on backdrop click + Keep editing and warns on ambiguous discard', async () => {
  const addOwnersMock = vi.fn().mockReturnValueOnce(httpErr(503));
  const { harness } = await setupCommunitiesTest({ addOwners: addOwnersMock });
  await harness.navigateByUrl(`/app/communities/${ID_A}/settings`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  findButton(root, 'Add owners')?.click();
  await vi.waitFor(() => expect(document.querySelector('#add-community-owners-form')).not.toBeNull());
  harness.detectChanges();
  const form = document.querySelector<HTMLElement>('#add-community-owners-form') as HTMLElement;
  fillOwnerRowInputs(form, 0, { unitNumber: 'C-301', ownerName: 'Meera Nair', mobile: '98765 43212' });
  harness.detectChanges();

  document.querySelector<HTMLElement>('.cdk-overlay-backdrop.ib-modal-backdrop')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Keep editing')).toBeDefined();
  });
  findButton(document, 'Keep editing')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(document.querySelector('#add-community-owners-form')).not.toBeNull();
  expect(document.querySelector<HTMLInputElement>('#add-community-owners-form input')?.value).toBe('C-301');

  document.querySelector<HTMLButtonElement>('button[form="add-community-owners-form"]')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(document, 'Cancel')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.body.textContent).toContain('already saved on the server');
    expect(findButton(document, 'Keep and retry')).toBeDefined();
  });
  findButton(document, 'Keep and retry')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(document.querySelector('#add-community-owners-form')).not.toBeNull();

  // Route guard while ambiguous retry is active shows abandon warning and Cancel keeps user on page
  const router = TestBed.inject(Router);
  const navPromise = router.navigate(['/app/communities']);
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Keep and retry')).toBeDefined();
  });
  findButton(document, 'Keep and retry')?.click();
  expect(await navPromise).toBe(false);

  // Start fresh -> Keep and retry preserves pending attempt; Discard retry key clears it
  findButton(document, 'Start fresh')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Keep and retry')).toBeDefined();
  });
  findButton(document, 'Keep and retry')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(findButton(document, 'Start fresh')).toBeDefined();

  // Escape on guarded ambiguous dialog also opens confirmation, and Discard retry key closes
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Discard retry key')).toBeDefined();
  });
  findButton(document, 'Discard retry key')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('#add-community-owners-form')).toBeNull();
  });
});
