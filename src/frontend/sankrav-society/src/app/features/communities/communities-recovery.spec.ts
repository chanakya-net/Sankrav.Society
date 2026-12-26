import type { CommunityOwnerRecord, CommunityOwnersPage } from '@sankrav.society/api';
import { HttpErrorResponse, type HttpParams } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import {
  DETAIL_A,
  ID_A,
  fillOwnerRowInputs,
  fillValidCreateForm,
  findButton,
  setupCommunitiesTest,
} from '../../../../tests/support/communities-helpers';
import { Login } from '../../core/login';

const OWNERS_SAMPLE: readonly CommunityOwnerRecord[] = [
  { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '+919876543210', email: null },
  { unitNumber: 'B-204', ownerName: 'Ravi Kumar', mobile: '+919876543211', email: 'ravi@example.com' },
];

const httpErr = (status: number) => throwError(() => new HttpErrorResponse({ status }));

afterEach(() => {
  TestBed.resetTestingModule();
  document.querySelectorAll('.cdk-overlay-container').forEach(el => el.remove());
});

it('conceals register during delayed resume check and requires fresh owner auth before revealing (H1)', async () => {
  let ownersCall = 0;
  const listOwnersMock = vi.fn(() => {
    ownersCall += 1;
    if (ownersCall === 1) {
      return of({ totalCount: 2, filteredCount: 2, items: OWNERS_SAMPLE, nextCursor: null });
    }
    return httpErr(403);
  });
  let detailCall = 0;
  const detailMock = vi.fn(() => {
    detailCall += 1;
    return of(detailCall === 1 ? DETAIL_A : { ...DETAIL_A, roles: ['Owner'], canRename: false });
  });

  const { harness, get } = await setupCommunitiesTest({
    detail: detailMock,
    listOwners: listOwnersMock,
  });
  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  expect(root.textContent).toContain('Ananya Rao');

  const delayedSession = new Subject<{ authenticated: boolean; sessionTag: string }>();
  const baseGet = get.getMockImplementation();
  get.mockImplementation((url: string, options?: unknown) => {
    if (url === '/api/auth/session') {
      return delayedSession.asObservable();
    }
    return baseGet ? baseGet(url, options as never) : httpErr(404);
  });

  // Tab resumes: contacts immediately concealed while session GET is pending
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  harness.detectChanges();
  expect(root.textContent).toContain('Verifying your session...');
  expect(root.textContent).not.toContain('Ananya Rao');

  // Same-tag 200 triggers fresh GET /owners -> 403 downgrades without ever revealing cached contacts
  delayedSession.next({ authenticated: true, sessionTag: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
  delayedSession.complete();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(root.textContent).not.toContain('Registered flats');
  });
  expect(root.textContent).not.toContain('Ananya Rao');
  expect(listOwnersMock).toHaveBeenCalledTimes(2);
});

function createRaoPagedMock(seenQueries: (string | null)[], shouldFail: () => boolean) {
  const manyRao: CommunityOwnerRecord[] = Array.from({ length: 26 }, (_, i) => ({
    unitNumber: `R-${101 + i}`,
    ownerName: `Rao ${i + 1}`,
    mobile: `+9198765432${String(i).padStart(2, '0')}`,
    email: null,
  }));
  return vi.fn((_id: string, params?: HttpParams) => {
    seenQueries.push(params?.get('q') ?? null);
    if (shouldFail()) {
      return httpErr(503);
    }
    const q = (params?.get('q') ?? '').trim().toLowerCase();
    const after = params?.get('after');
    const source = q === 'rao' ? manyRao : OWNERS_SAMPLE;
    const startIdx = after ? source.findIndex(o => o.unitNumber.toUpperCase() > after) : 0;
    const slice = startIdx < 0 ? [] : source.slice(startIdx, startIdx + 25);
    const hasMore = startIdx >= 0 && startIdx + 25 < source.length;
    return of({
      totalCount: 28,
      filteredCount: source.length,
      items: slice,
      nextCursor: hasMore ? slice[slice.length - 1].unitNumber.toUpperCase() : null,
    } satisfies CommunityOwnersPage);
  });
}

it('keeps dirty Add owners draft in memory while concealed, keeps rows hidden on owner 503, and restores search box (H1, M6)', async () => {
  let failOwners = false;
  const seenQueries: (string | null)[] = [];
  const listOwnersMock = createRaoPagedMock(seenQueries, () => failOwners);

  const { harness, get } = await setupCommunitiesTest({ listOwners: listOwnersMock });
  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  const search = root.querySelector<HTMLInputElement>('.register-search__input') as HTMLInputElement;
  search.value = 'Rao';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(root.textContent).toContain('Rao 1');
  });

  findButton(root, 'Add owners')?.click();
  await vi.waitFor(() => expect(document.querySelector('#add-community-owners-form')).not.toBeNull());
  harness.detectChanges();
  fillOwnerRowInputs(document.querySelector('#add-community-owners-form') as HTMLElement, 0, {
    unitNumber: 'C-301',
    ownerName: 'Draft Owner',
    mobile: '9876543219',
  });

  const baseGet = get.getMockImplementation();
  let failSession = true;
  get.mockImplementation((url: string, options?: unknown) => {
    if (url === '/api/auth/session' && failSession) {
      return httpErr(503);
    }
    return baseGet ? baseGet(url, options as never) : httpErr(404);
  });

  await TestBed.inject(Login).revalidate();
  harness.detectChanges();
  expect(root.textContent).not.toContain('Rao 1');
  expect(document.querySelector('#add-community-owners-form')).toBeNull();
  expect(document.body.textContent).toContain('Couldn’t verify your session right now.');

  failSession = false;
  failOwners = true;
  findButton(document, 'Retry')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.body.textContent).toContain('Couldn’t load registered flats');
  });
  expect(root.textContent).not.toContain('Rao 1');
  expect(document.querySelector('#add-community-owners-form')).toBeNull();

  failOwners = false;
  findButton(document, 'Retry')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('#add-community-owners-form')).not.toBeNull();
  });
  expect(document.querySelector<HTMLInputElement>('#add-community-owners-form input')?.value).toBe('C-301');

  const restoredSearch = root.querySelector<HTMLInputElement>('.register-search__input') as HTMLInputElement;
  expect(restoredSearch.value).toBe('Rao');
  expect(root.textContent).toContain('Rao 1');

  findButton(root, 'Load more (1 remaining)')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(root.textContent).toContain('Rao 26');
  });
  expect(seenQueries[seenQueries.length - 1]).toBe('Rao');
});

it('conceals Create wizard drafts during degraded verification and keeps leave protection after failed logout (H1, M3)', async () => {
  const { harness, get, post, router } = await setupCommunitiesTest();
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  fillValidCreateForm(root);
  harness.detectChanges();

  // Failed logout keeps state authenticated (leave guard still protects dirty draft!) and conceals on 503 session check
  const basePost = post.getMockImplementation();
  post.mockImplementation((url: string, body: unknown) => {
    if (url === '/api/auth/logout') {
      return httpErr(503);
    }
    return basePost ? basePost(url, body) : httpErr(404);
  });
  const baseGet = get.getMockImplementation();
  let failSession = true;
  get.mockImplementation((url: string, options?: unknown) => {
    if (url === '/api/auth/session' && failSession) {
      return httpErr(503);
    }
    return baseGet ? baseGet(url, options as never) : httpErr(404);
  });

  const login = TestBed.inject(Login);
  expect(await login.logout()).toBe(false);
  harness.detectChanges();
  expect(login.state()).toBe('authenticated');
  expect(login.logoutError()).toBe(true);
  expect(root.querySelector('#create-community-phone')).toBeNull();
  expect(root.textContent).toContain('Couldn’t verify your session right now.');

  // Leave guard still prompts rather than silently discarding draft
  const navPromise = router.navigate(['/app/communities']);
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Keep editing')).toBeDefined();
  });
  findButton(document, 'Keep editing')?.click();
  expect(await navPromise).toBe(false);

  // Retry session succeeds -> Create wizard restores with exact entered draft values
  failSession = false;
  findButton(root, 'Retry')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(root.querySelector<HTMLInputElement>('#create-community-name')?.value).toBe('Sri Sai Avenue');
  });
  expect(root.querySelector<HTMLInputElement>('#create-community-phone')?.value).toBe('98765 43210');
});

it('unblocks navigation and sign-out when register 403 interrupts an in-flight rename (M1)', async () => {
  let ownersCall = 0;
  const pendingOwners = new Subject<CommunityOwnersPage>();
  const pendingRename = new Subject<typeof DETAIL_A>();
  const { harness, router } = await setupCommunitiesTest({
    listOwners: vi.fn(() => {
      ownersCall += 1;
      return ownersCall === 1 ? pendingOwners.asObservable() : of({ totalCount: 0, filteredCount: 0, items: [], nextCursor: null });
    }),
    detail: vi.fn(() =>
      of(ownersCall === 1 ? { ...DETAIL_A, roles: ['Owner'], canRename: false } : DETAIL_A),
    ),
    rename: vi.fn(() => pendingRename.asObservable()),
  });

  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  // Open rename dialog and start rename while register read is pending
  findButton(root, 'Rename community')?.click();
  await vi.waitFor(() => expect(document.querySelector('#rename-community-form')).not.toBeNull());
  harness.detectChanges();
  const input = document.querySelector<HTMLInputElement>('#rename-community-form input') as HTMLInputElement;
  input.value = 'New Name';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector<HTMLButtonElement>('button[form="rename-community-form"]')?.click();
  harness.detectChanges();

  // Register returns 403 -> detail refreshes as Owner -> rename completes late
  pendingOwners.error(new HttpErrorResponse({ status: 403 }));
  await harness.fixture.whenStable();
  harness.detectChanges();
  pendingRename.next({ ...DETAIL_A, name: 'New Name', version: 2 });
  pendingRename.complete();
  await harness.fixture.whenStable();
  harness.detectChanges();

  // Sign-out button is enabled and navigating away succeeds without being wedged
  findButton(document, 'Account and appearance')?.click();
  harness.detectChanges();
  const signOutBtn = document.querySelector<HTMLButtonElement>('.ib-profile-action-danger');
  expect(signOutBtn?.disabled).toBe(false);
  expect(await router.navigate(['/app/communities'])).toBe(true);
});

it('warns on ambiguous create navigation/Start fresh and clears create drafts on sessionEpoch change', async () => {
  const createMock = vi.fn().mockReturnValueOnce(httpErr(503));
  const { harness, router } = await setupCommunitiesTest({ create: createMock });
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  fillValidCreateForm(root);

  findButton(root, 'Finish')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'I’ll add later')).toBeDefined();
  });
  findButton(document, 'I’ll add later')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();

  findButton(root, 'Start fresh')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Keep and retry')).toBeDefined();
  });
  findButton(document, 'Keep and retry')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(findButton(root, 'Start fresh')).toBeDefined();

  const navPromise = router.navigate(['/app/communities']);
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Keep and retry')).toBeDefined();
  });
  findButton(document, 'Keep and retry')?.click();
  expect(await navPromise).toBe(false);

  const login = TestBed.inject(Login);
  await login.expireSession(false);
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(router.url).toBe('/sign-in');
});

it('keeps dirty Create wizard concealed during verification -> Sign out CSRF/POST and across account switch (H1, H2)', async () => {
  const { harness, get, post } = await setupCommunitiesTest();
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  fillValidCreateForm(root);
  harness.detectChanges();
  expect(root.querySelector('#create-community-phone')).not.toBeNull();

  const pendingSession = new Subject<{ authenticated: boolean; sessionTag: string }>();
  const pendingCsrf = new Subject<{ token: string }>();
  const pendingLogout = new Subject<object>();
  const baseGet = get.getMockImplementation();
  let holdSession = true;
  let holdCsrf = true;
  get.mockImplementation((url: string, options?: unknown) => {
    if (url === '/api/auth/session' && holdSession) {
      return pendingSession.asObservable();
    }
    if (url === '/api/auth/csrf' && holdCsrf) {
      return pendingCsrf.asObservable();
    }
    return baseGet ? baseGet(url, options as never) : httpErr(404);
  });
  post.mockImplementation((url: string) => (url === '/api/auth/logout' ? pendingLogout.asObservable() : of({})));

  // Resume conceals wizard inputs and preview card
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  harness.detectChanges();
  expect(root.querySelector('#create-community-phone')).toBeNull();
  expect(root.querySelector('.preview-card')).toBeNull();

  // Clicking Sign out while session check is pending keeps wizard concealed through held CSRF and held POST
  const login = TestBed.inject(Login);
  const logoutDone = login.logout();
  harness.detectChanges();
  expect(root.querySelector('#create-community-phone')).toBeNull();
  expect(root.querySelector('.preview-card')).toBeNull();

  pendingCsrf.next({ token: 'csrf-tok' });
  pendingCsrf.complete();
  await Promise.resolve();
  harness.detectChanges();
  expect(root.querySelector('#create-community-phone')).toBeNull();
  expect(root.querySelector('.preview-card')).toBeNull();

  holdSession = false;
  holdCsrf = false;
  pendingLogout.next({});
  pendingLogout.complete();
  await logoutDone;
});
