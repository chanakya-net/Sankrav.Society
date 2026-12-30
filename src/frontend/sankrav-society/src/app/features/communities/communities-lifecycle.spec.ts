import type { CommunitySummary } from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { IbConfirmService } from '@sankrav.society/ui';
import { of, Subject, throwError } from 'rxjs';
import {
  ID_A,
  ID_B,
  fillOwnerRowInputs,
  fillValidCreateForm,
  findButton,
  setupCommunitiesTest,
} from '../../../../tests/support/communities-helpers';
import { Login } from '../../core/login';

const TAG_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const httpErr = (status: number) => throwError(() => new HttpErrorResponse({ status }));

afterEach(() => {
  TestBed.resetTestingModule();
  document.querySelectorAll('.cdk-overlay-container').forEach(el => el.remove());
});

it('restarts entry discovery on session replacement at /app for held and errored lists (M3)', async () => {
  const heldListA = new Subject<readonly CommunitySummary[]>();
  let listCalls = 0;
  const listMock = vi.fn(() => {
    listCalls += 1;
    if (listCalls === 1) {
      return heldListA.asObservable();
    }
    return of([{ id: ID_B, name: 'Lotus Heights', roles: ['Owner'] }] satisfies readonly CommunitySummary[]);
  });

  const { harness, get, router } = await setupCommunitiesTest({ list: listMock });
  await harness.navigateByUrl('/app');
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(heldListA.observed).toBe(true);
  expect(listCalls).toBe(1);

  // Replace session with B while already at /app -> A's list unsubscribes, 1 B list loads, routes to B home
  const baseGet = get.getMockImplementation();
  let currentTag = TAG_B;
  get.mockImplementation((url: string, options?: unknown) => {
    if (url === '/api/auth/session') {
      return of({ authenticated: true, sessionTag: currentTag });
    }
    return baseGet ? baseGet(url, options as never) : httpErr(404);
  });

  await TestBed.inject(Login).revalidate();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(router.url).toBe(`/app/communities/${ID_B}`);
  });
  expect(heldListA.observed).toBe(false);
  expect(listCalls).toBe(2);

  // Second scenario: errored list at /app recovers automatically when account C replaces B
  listMock.mockReturnValueOnce(httpErr(503)).mockReturnValueOnce(of([]));
  await harness.navigateByUrl('/app');
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(harness.routeNativeElement?.textContent).toContain('temporarily unavailable');
  });

  currentTag = 'cccccccccccccccccccccccccccccccc';
  await TestBed.inject(Login).revalidate();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(router.url).toBe('/app/communities/new');
  });

  // Third scenario: Retry button on /app error screen works and routes to /app/communities for many
  listMock
    .mockReturnValueOnce(httpErr(503))
    .mockReturnValueOnce(
      of([
        { id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'] },
        { id: ID_B, name: 'Lotus Heights', roles: ['Owner'] },
      ]),
    );
  await harness.navigateByUrl('/app');
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(harness.routeNativeElement as HTMLElement, 'Retry')).toBeDefined();
  });
  findButton(harness.routeNativeElement as HTMLElement, 'Retry')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(router.url).toBe('/app/communities');
  });
});

it('cancels open discard and ambiguous-retry confirmations on account switch without touching B (M4)', async () => {
  const { harness, get } = await setupCommunitiesTest({
    create: vi.fn(() => httpErr(503)),
    addOwners: vi.fn(() => httpErr(503)),
  });
  await harness.navigateByUrl(`/app/communities/${ID_A}/settings`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  // 1) Open dirty Add owners discard confirmation, then switch session to B
  findButton(root, 'Add owners')?.click();
  await vi.waitFor(() => expect(document.querySelector('#add-community-owners-form')).not.toBeNull());
  harness.detectChanges();
  fillOwnerRowInputs(document.querySelector('#add-community-owners-form') as HTMLElement, 0, {
    unitNumber: 'C-301',
    ownerName: 'Draft Owner',
    mobile: '9876543219',
  });
  // Trigger ambiguous error, click Start fresh -> Discard retry key works, then open Cancel discard and switch
  document.querySelector<HTMLButtonElement>('button[form="add-community-owners-form"]')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Start fresh')).toBeDefined();
  });
  findButton(document, 'Start fresh')?.click();
  const confirm = TestBed.inject(IbConfirmService);
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Discard retry key')).toBeDefined();
  });
  findButton(document, 'Discard retry key')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(confirm.active()).toBeNull();
  });

  findButton(document, 'Cancel')?.click();
  await vi.waitFor(() => expect(confirm.active()).not.toBeNull());

  const baseGet = get.getMockImplementation();
  const tag = TAG_B;
  get.mockImplementation((url: string, options?: unknown) => {
    if (url === '/api/auth/session') {
      return of({ authenticated: true, sessionTag: tag });
    }
    return baseGet ? baseGet(url, options as never) : httpErr(404);
  });

  await TestBed.inject(Login).revalidate();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(confirm.active()).toBeNull();
  });
});

it('cancels Create wizard ambiguous-retry confirmation on account switch and allows Discard retry key (M4)', async () => {
  const { harness, get } = await setupCommunitiesTest({
    create: vi.fn(() => httpErr(503)),
  });
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const createRoot = harness.routeNativeElement as HTMLElement;
  const confirm = TestBed.inject(IbConfirmService);
  fillValidCreateForm(createRoot);
  findButton(createRoot, 'Finish')?.click();
  await vi.waitFor(() => expect(findButton(document, 'I’ll add later')).toBeDefined());
  findButton(document, 'I’ll add later')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(createRoot, 'Start fresh')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Discard retry key')).toBeDefined();
  });
  findButton(document, 'Discard retry key')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(confirm.active()).toBeNull();
    expect(findButton(createRoot, 'Finish')?.disabled).toBe(false);
  });

  findButton(createRoot, 'Finish')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'I’ll add later')).toBeDefined();
  });
  findButton(document, 'I’ll add later')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(createRoot, 'Start fresh')?.click();
  await vi.waitFor(() => expect(confirm.active()).not.toBeNull());

  const baseGet = get.getMockImplementation();
  get.mockImplementation((url: string, options?: unknown) =>
    url === '/api/auth/session'
      ? of({ authenticated: true, sessionTag: 'cccccccccccccccccccccccccccccccc' })
      : baseGet
        ? baseGet(url, options as never)
        : httpErr(404),
  );
  await TestBed.inject(Login).revalidate();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(confirm.active()).toBeNull();
  });
});

it('cancels route leave-guard discard prompt on account switch and ignores non-matching cancel tokens (M4)', async () => {
  const { harness, get } = await setupCommunitiesTest();
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  fillValidCreateForm(harness.routeNativeElement as HTMLElement);

  const confirm = TestBed.inject(IbConfirmService);
  const router = TestBed.inject(Router);
  const navPromise = router.navigate(['/app/communities']);
  await vi.waitFor(() => expect(confirm.active()).not.toBeNull());

  const baseGet = get.getMockImplementation();
  get.mockImplementation((url: string, options?: unknown) =>
    url === '/api/auth/session'
      ? of({ authenticated: true, sessionTag: 'dddddddddddddddddddddddddddddddd' })
      : baseGet
        ? baseGet(url, options as never)
        : httpErr(404),
  );
  await TestBed.inject(Login).revalidate();
  expect(await navPromise).toBe(false);
  expect(confirm.active()).toBeNull();

  // Cancelling a non-matching confirmation token leaves the active confirmation untouched
  const activeReq = {
    title: 'Active',
    message: 'Stay open',
    confirmLabel: 'OK',
    cancelLabel: 'Cancel',
  };
  const pending = confirm.confirm(activeReq);
  confirm.cancel({ ...activeReq });
  expect(confirm.active()).not.toBeNull();
  confirm.cancel(activeReq);
  expect(await pending).toBe(false);
  confirm.cancel();
});

it('cancels Rename discard confirmation when register 403 removes dialog during downgrade or admin restoration (L1)', async () => {
  const pendingOwners = new Subject<{ totalCount: number; filteredCount: number; items: readonly []; nextCursor: null }>();
  const pendingDetail = new Subject<{ id: string; name: string; roles: readonly string[]; version: number; canRename: boolean }>();
  let detailCalls = 0;
  let ownersCalls = 0;
  const { harness } = await setupCommunitiesTest({
    detail: vi.fn(() => {
      detailCalls += 1;
      if (detailCalls === 1) {
        return of({ id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'], version: 1, canRename: true });
      }
      return pendingDetail.asObservable();
    }),
    listOwners: vi.fn(() => {
      ownersCalls += 1;
      return ownersCalls === 1
        ? pendingOwners.asObservable()
        : of({ totalCount: 0, filteredCount: 0, items: [], nextCursor: null });
    }),
  });

  await harness.navigateByUrl(`/app/communities/${ID_A}/settings`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  // Open dirty Rename dialog and trigger its discard confirmation while register GET is pending
  findButton(root, 'Rename community')?.click();
  await vi.waitFor(() => expect(document.querySelector('#rename-community-form')).not.toBeNull());
  harness.detectChanges();
  const input = document.querySelector<HTMLInputElement>('#rename-community-form input') as HTMLInputElement;
  input.value = 'Edited Name';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  findButton(document, 'Cancel')?.click();
  const confirm = TestBed.inject(IbConfirmService);
  await vi.waitFor(() => expect(confirm.active()).not.toBeNull());

  // Register returns 403 -> permission suspension unmounts Rename dialog -> confirmation cancelled immediately
  pendingOwners.error(new HttpErrorResponse({ status: 403 }));
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('#rename-community-form')).toBeNull();
    expect(confirm.active()).toBeNull();
  });

  // Even if detail refresh restores Administrator access, no stale prompt or dialog reappears
  pendingDetail.next({ id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'], version: 1, canRename: true });
  pendingDetail.complete();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(confirm.active()).toBeNull();
  expect(document.querySelector('#rename-community-form')).toBeNull();

  // Dialog can still be opened fresh when explicitly requested
  findButton(root, 'Rename community')?.click();
  await vi.waitFor(() => expect(document.querySelector('#rename-community-form')).not.toBeNull());
});

it('keeps removed Add owners dialog closed after admin restoration while preserving drafts across session concealment (L1)', async () => {
  const pendingOwners = new Subject<{ totalCount: number; filteredCount: number; items: readonly []; nextCursor: null }>();
  const pendingDetail = new Subject<{ id: string; name: string; roles: readonly string[]; version: number; canRename: boolean }>();
  let detailCalls = 0;
  let ownersCalls = 0;
  const { harness, get } = await setupCommunitiesTest({
    detail: vi.fn(() => {
      detailCalls += 1;
      if (detailCalls === 1) {
        return of({ id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'], version: 1, canRename: true });
      }
      return pendingDetail.asObservable();
    }),
    listOwners: vi.fn(() => {
      ownersCalls += 1;
      return ownersCalls === 3
        ? pendingOwners.asObservable()
        : of({ totalCount: 0, filteredCount: 0, items: [], nextCursor: null });
    }),
  });

  await harness.navigateByUrl(`/app/communities/${ID_A}/settings`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  const login = TestBed.inject(Login);
  const initialTag = login.sessionTag() as string;

  // Open dirty Add owners dialog
  findButton(root, 'Add owners')?.click();
  await vi.waitFor(() => expect(document.querySelector('#add-community-owners-form')).not.toBeNull());
  harness.detectChanges();
  const unitInput = document.querySelector<HTMLInputElement>('#add-community-owners-form input[placeholder="A-101"]') as HTMLInputElement;
  unitInput.value = 'B-202';
  unitInput.dispatchEvent(new Event('input', { bubbles: true }));
  harness.detectChanges();

  // Ordinary session concealment and same-tag revalidation preserves the open Add owners draft
  const heldReverify = new Subject<{ authenticated: boolean; sessionTag: string }>();
  const baseGet = get.getMockImplementation();
  get.mockImplementation((url: string, options?: unknown) =>
    url === '/api/auth/session' ? heldReverify.asObservable() : (baseGet ? baseGet(url, options as never) : httpErr(404)),
  );
  const pReverify = login.revalidate();
  harness.detectChanges();
  expect(login.sensitiveViewConcealed()).toBe(true);
  heldReverify.next({ authenticated: true, sessionTag: initialTag });
  heldReverify.complete();
  expect(await pReverify).toBe(true);
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector<HTMLInputElement>('#add-community-owners-form input[placeholder="A-101"]')?.value).toBe('B-202');
  });

  // Subsequent register 403 suspends admin permissions and closes Add owners dialog even if Administrator is later restored
  const heldReverify2 = new Subject<{ authenticated: boolean; sessionTag: string }>();
  get.mockImplementation((url: string, options?: unknown) =>
    url === '/api/auth/session' ? heldReverify2.asObservable() : (baseGet ? baseGet(url, options as never) : httpErr(404)),
  );
  const pReverify2 = login.revalidate();
  heldReverify2.next({ authenticated: true, sessionTag: initialTag });
  heldReverify2.complete();
  expect(await pReverify2).toBe(true);
  await vi.waitFor(() => expect(pendingOwners.observed).toBe(true));

  pendingOwners.error(new HttpErrorResponse({ status: 403 }));
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('#add-community-owners-form')).toBeNull();
  });
  pendingDetail.next({ id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'], version: 1, canRename: true });
  pendingDetail.complete();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(document.querySelector('#add-community-owners-form')).toBeNull();
});

it('ignores stacked confirm backdrop/Escape on guarded dialog and guards destroyed Add owners finishClose (L6, L7)', async () => {
  const pendingDetail = new Subject<{ id: string; name: string; roles: readonly string[]; version: number; canRename: boolean }>();
  let detailCalls = 0;
  const { harness } = await setupCommunitiesTest({
    detail: vi.fn(() => {
      detailCalls += 1;
      return detailCalls === 1
        ? of({ id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'], version: 1, canRename: true })
        : pendingDetail.asObservable();
    }),
    addOwners: vi.fn(() => httpErr(403)),
  });

  await harness.navigateByUrl(`/app/communities/${ID_A}/settings`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  // Open dirty Add owners dialog
  findButton(root, 'Add owners')?.click();
  await vi.waitFor(() => expect(document.querySelector('#add-community-owners-form')).not.toBeNull());
  harness.detectChanges();
  fillOwnerRowInputs(document.querySelector('#add-community-owners-form') as HTMLElement, 0, {
    unitNumber: 'C-301',
    ownerName: 'Meera Nair',
    mobile: '9876543210',
  });
  harness.detectChanges();

  // L6: External confirmation stacked over the guarded dialog must not be hijacked by backdrop click or Escape
  const confirm = TestBed.inject(IbConfirmService);
  const externalReq = {
    title: 'Leave community?',
    message: 'External route guard prompt',
    confirmLabel: 'Leave',
    cancelLabel: 'Stay',
  };
  const externalPending = confirm.confirm(externalReq);
  harness.detectChanges();
  await vi.waitFor(() => expect(document.querySelectorAll('.cdk-overlay-backdrop.ib-modal-backdrop').length).toBeGreaterThanOrEqual(2));

  const backdrops = document.querySelectorAll<HTMLElement>('.cdk-overlay-backdrop.ib-modal-backdrop');
  const confirmBackdrop = backdrops.item(backdrops.length - 1);
  confirmBackdrop.click();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  harness.detectChanges();
  expect(confirm.active()?.title).toBe('Leave community?');
  confirm.respond(false);
  expect(await externalPending).toBe(false);
  harness.detectChanges();

  // L7: Submitting Add owners -> 403 revokes admin -> dialog destroyed -> revoked callback emits no NG0953 warning
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  document.querySelector<HTMLButtonElement>('button[form="add-community-owners-form"]')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('#add-community-owners-form')).toBeNull();
  });
  pendingDetail.next({ id: ID_A, name: 'Sri Sai Avenue', roles: ['Owner'], version: 1, canRename: false });
  pendingDetail.complete();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(warnSpy.mock.calls.flat().join(' ')).not.toContain('NG0953');
  warnSpy.mockRestore();
});

it('defers stale-tag GET 401 during revalidation: switches on B, expires on same-tag or degraded (R2-L2, R3-L1)', async () => {
  for (const outcome of ['replaced', 'same-tag', 'degraded'] as const) {
    TestBed.resetTestingModule();
    const heldDetail = new Subject<{ id: string; name: string; roles: readonly string[]; version: number; canRename: boolean }>();
    let detailCalls = 0;
    const { harness, get, router } = await setupCommunitiesTest({
      detail: vi.fn(() => {
        detailCalls += 1;
        return detailCalls === 1
          ? heldDetail.asObservable()
          : of({ id: ID_B, name: 'Lotus Heights', roles: ['Owner'], version: 1, canRename: false });
      }),
      list: vi.fn(() => of([{ id: ID_B, name: 'Lotus Heights', roles: ['Owner'] }] satisfies readonly CommunitySummary[])),
    });

    await harness.navigateByUrl(`/app/communities/${ID_A}`);
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(heldDetail.observed).toBe(true);

    const login = TestBed.inject(Login);
    const currentTag = login.sessionTag() as string;
    const heldReverify = new Subject<{ authenticated: boolean; sessionTag: string }>();
    const baseGet = get.getMockImplementation();
    get.mockImplementation((url: string, options?: unknown) =>
      url === '/api/auth/session' ? heldReverify.asObservable() : (baseGet ? baseGet(url, options as never) : httpErr(404)),
    );

    const pReverify = login.revalidate();
    expect(login.revalidating()).toBe(true);
    heldDetail.error(new HttpErrorResponse({ status: 401 }));
    expect(login.state()).toBe('authenticated');

    if (outcome === 'replaced') {
      heldReverify.next({ authenticated: true, sessionTag: TAG_B });
      heldReverify.complete();
      expect(await pReverify).toBe(true);
      await vi.waitFor(() => expect([login.sessionTag(), router.url]).toEqual([TAG_B, `/app/communities/${ID_B}`]));
    } else {
      if (outcome === 'same-tag') {
        heldReverify.next({ authenticated: true, sessionTag: currentTag });
        heldReverify.complete();
      } else {
        heldReverify.error(new HttpErrorResponse({ status: 503 }));
      }
      await pReverify;
      await vi.waitFor(() => expect([login.state(), router.url]).toEqual(['expired', '/sign-in']));
    }
  }
});
