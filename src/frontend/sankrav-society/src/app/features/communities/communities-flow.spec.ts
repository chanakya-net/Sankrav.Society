import type { CommunityDetail, CommunitySummary } from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import {
  DETAIL_A,
  DETAIL_B,
  ID_A,
  ID_B,
  fillValidCreateForm,
  findButton,
  setField,
  setupCommunitiesTest,
} from '../../../../tests/support/communities-helpers';

afterEach(() => {
  TestBed.resetTestingModule();
  document.querySelectorAll('.cdk-overlay-container').forEach(el => el.remove());
});

it('routes /app to onboarding for 0, home for 1, chooser for many, and shows Retry on outage', async () => {
  const empty = await setupCommunitiesTest({ list: vi.fn(() => of([])) });
  await empty.harness.navigateByUrl('/app');
  await vi.waitFor(() => {
    empty.harness.detectChanges();
    expect(empty.router.url).toBe('/app/communities/new');
    expect(empty.harness.routeNativeElement?.textContent).toContain('Enter apartment details');
  });
  expect(empty.harness.routeNativeElement?.textContent).not.toContain('Cancel');
  TestBed.resetTestingModule();

  const single = await setupCommunitiesTest({
    list: vi.fn(() => of([{ id: ID_A, name: DETAIL_A.name, roles: DETAIL_A.roles }])),
  });
  await single.harness.navigateByUrl('/app');
  await vi.waitFor(() => expect(single.router.url).toBe(`/app/communities/${ID_A}`));
  TestBed.resetTestingModule();

  const listMock = vi
    .fn()
    .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })))
    .mockReturnValue(
      of([
        { id: ID_A, name: DETAIL_A.name, roles: DETAIL_A.roles },
        { id: ID_B, name: DETAIL_B.name, roles: DETAIL_B.roles },
      ]),
    );
  const outage = await setupCommunitiesTest({ list: listMock });
  await outage.harness.navigateByUrl('/app');
  await outage.harness.fixture.whenStable();
  outage.harness.detectChanges();
  expect(outage.router.url).toBe('/app');
  findButton(outage.harness.routeNativeElement as HTMLElement, 'Retry')?.click();
  await vi.waitFor(() => expect(outage.router.url).toBe('/app/communities'));
});

it('reuses list on /app and lost-membership redirects without duplicate GETs while manual nav refreshes', async () => {
  const listMock = vi.fn(() =>
    of([
      { id: ID_A, name: DETAIL_A.name, roles: DETAIL_A.roles },
      { id: ID_B, name: DETAIL_B.name, roles: DETAIL_B.roles },
    ]),
  );
  const detailMock = vi
    .fn()
    .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 404 })))
    .mockReturnValue(of(DETAIL_A));

  const { harness, router } = await setupCommunitiesTest({ list: listMock, detail: detailMock });

  await harness.navigateByUrl('/app');
  await vi.waitFor(() => expect(router.url).toBe('/app/communities'));
  expect(listMock).toHaveBeenCalledTimes(1);

  await harness.navigateByUrl(`/app/communities/${ID_B}`);
  await vi.waitFor(() => expect(router.url).toBe('/app/communities'));
  expect(listMock).toHaveBeenCalledTimes(2);

  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await vi.waitFor(() => expect(router.url).toBe(`/app/communities/${ID_A}`));
  await harness.navigateByUrl('/app/communities');
  await vi.waitFor(() => expect(router.url).toBe('/app/communities'));
  expect(listMock).toHaveBeenCalledTimes(3);
});

it('renders duplicate-name references, loading, empty state, and error retry on My communities', async () => {
  const pendingList = new Subject<readonly CommunitySummary[]>();
  const emptySetup = await setupCommunitiesTest({ list: vi.fn(() => pendingList.asObservable()) });
  await emptySetup.harness.navigateByUrl('/app/communities');
  emptySetup.harness.detectChanges();
  expect(emptySetup.harness.routeNativeElement?.textContent).toContain('Loading your communities');
  pendingList.next([]);
  pendingList.complete();
  await emptySetup.harness.fixture.whenStable();
  emptySetup.harness.detectChanges();
  expect(emptySetup.harness.routeNativeElement?.textContent).toContain('No apartment communities yet');
  TestBed.resetTestingModule();

  const listMock = vi
    .fn()
    .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })))
    .mockReturnValueOnce(
      of([
        { id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'] },
        { id: ID_B, name: 'Sri Sai Avenue', roles: ['Owner', 'Renter', 'CustomRole'] },
      ]),
    );
  const { harness } = await setupCommunitiesTest({ list: listMock });
  await harness.navigateByUrl('/app/communities');
  await harness.fixture.whenStable();
  harness.detectChanges();

  findButton(harness.routeNativeElement as HTMLElement, 'Retry')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();

  const text = harness.routeNativeElement?.textContent ?? '';
  expect(text).toContain('Ref 11111111');
  expect(text).toContain('Ref 22222222');
  expect(text).toContain('Administrator');
  expect(text).toContain('CustomRole');

  // On /app/communities, only Communities is active (not Home)
  const listRoot = harness.routeNativeElement as HTMLElement;
  const activeMobileLinks = Array.from(listRoot.querySelectorAll('.mobile-bottom-nav [aria-current="page"]'));
  expect(activeMobileLinks).toHaveLength(1);
  expect(activeMobileLinks[0].textContent).toContain('Communities');

  // Filter communities by name, role, reference, and unmatched query
  setField(listRoot, 'input[type="search"]', 'Sri Sai');
  harness.detectChanges();
  expect(listRoot.querySelectorAll('.community-row')).toHaveLength(2);

  setField(listRoot, 'input[type="search"]', 'customrole');
  harness.detectChanges();
  expect(listRoot.querySelectorAll('.community-row')).toHaveLength(1);

  setField(listRoot, 'input[type="search"]', '22222222');
  harness.detectChanges();
  expect(listRoot.querySelectorAll('.community-row')).toHaveLength(1);

  setField(listRoot, 'input[type="search"]', 'no-such-community');
  harness.detectChanges();
  expect(listRoot.textContent).toContain('No communities match');

  setField(listRoot, 'input[type="search"]', '');
  harness.detectChanges();
  expect(listRoot.querySelectorAll('.community-row')).toHaveLength(2);
});

it('validates all six fields, focuses first invalid, and retries reconcile without firing discard guard', async () => {
  const listMock = vi
    .fn()
    .mockReturnValueOnce(of([{ id: ID_B, name: DETAIL_B.name, roles: DETAIL_B.roles }]))
    .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })))
    .mockReturnValue(
      of([
        { id: ID_A, name: DETAIL_A.name, roles: DETAIL_A.roles },
        { id: ID_B, name: DETAIL_B.name, roles: DETAIL_B.roles },
      ]),
    );
  const createMock = vi.fn(() => of(DETAIL_A));
  const { harness, router } = await setupCommunitiesTest({ list: listMock, create: createMock });
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  const finish = () => {
    findButton(root, 'Finish')?.click();
    harness.detectChanges();
  };

  finish();
  expect(document.activeElement?.id).toBe('create-community-name');
  setField(root, '#create-community-name', 'Sri Sai Avenue');
  finish();
  expect(document.activeElement?.id).toBe('create-community-address');
  setField(root, '#create-community-address', 'Plot 12, Hyderabad');
  finish();
  expect(document.activeElement?.id).toBe('create-community-state');
  setField(root, '#create-community-state', 'IN-TG', 'change');
  finish();
  expect(document.activeElement?.id).toBe('create-community-pin');
  setField(root, '#create-community-pin', '500081');
  finish();
  expect(document.activeElement?.id).toBe('create-community-phone');
  setField(root, '#create-community-phone', '9876543210');
  finish();
  expect(document.activeElement?.id).toBe('create-community-email');

  setField(root, '#create-community-email', 'Office@SriSai.org');
  finish();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'I’ll add later')).toBeDefined();
  });
  expect(createMock).not.toHaveBeenCalled();

  findButton(document, 'I’ll add later')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(createMock).toHaveBeenCalledTimes(1);
  expect(root.textContent).toContain('Retry loading');

  findButton(root, 'Retry loading')?.click();
  await vi.waitFor(() => expect(router.url).toBe(`/app/communities/${ID_A}`));
  expect(createMock).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
});

it('confirms discarding unsaved create edits, blocks navigation while saving, and handles beforeunload', async () => {
  const pendingCreate = new Subject<CommunityDetail>();
  const { harness, router } = await setupCommunitiesTest({ create: vi.fn(() => pendingCreate.asObservable()) });
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  fillValidCreateForm(root);
  harness.detectChanges();

  const beforeUnload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(beforeUnload);
  expect(beforeUnload.defaultPrevented).toBe(true);

  findButton(root, 'Cancel')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Keep editing')).toBeDefined();
  });
  findButton(document, 'Keep editing')?.click();
  await harness.fixture.whenStable();
  expect(router.url).toBe('/app/communities/new');

  findButton(root, 'Finish')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'I’ll add later')).toBeDefined();
  });
  findButton(document, 'I’ll add later')?.click();
  harness.detectChanges();
  expect(await router.navigate(['/app/communities'])).toBe(false);

  pendingCreate.next(DETAIL_A);
  pendingCreate.complete();
  await vi.waitFor(() => expect(router.url).toBe(`/app/communities/${ID_A}`));
});

it('discards dirty create draft on confirm and bypasses discard guard on sign-out', async () => {
  const { harness, router } = await setupCommunitiesTest();
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  // Fill dirty form -> Cancel -> Discard changes
  fillValidCreateForm(root);
  harness.detectChanges();
  findButton(root, 'Cancel')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Discard changes')).toBeDefined();
  });
  findButton(document, 'Discard changes')?.click();
  await vi.waitFor(() => expect(router.url).toBe('/app/communities'));

  // Reopen create with returnTo state, blur fields, verify server field error, then sign out bypassing discard guard
  await router.navigate(['/app/communities/new'], { state: { returnTo: `/app/communities/${ID_A}` } });
  await harness.fixture.whenStable();
  harness.detectChanges();
  const newRoot = harness.routeNativeElement as HTMLElement;
  const fieldSelectors = [
    '#create-community-name',
    '#create-community-address',
    '#create-community-state',
    '#create-community-pin',
    '#create-community-phone',
    '#create-community-email',
  ];
  for (const sel of fieldSelectors) {
    newRoot.querySelector(sel)?.dispatchEvent(new Event('blur'));
  }
  harness.detectChanges();
  expect(newRoot.textContent).toContain('Enter a community name');

  setField(newRoot, '#create-community-name', 'Draft');
  harness.detectChanges();

  // Exercise sidebar collapse, breadcrumb on /new, account popover, and BrnSheet mobile drawer before signing out
  expect(newRoot.querySelector('.header-crumb__current')?.textContent?.trim()).toBe('Add an apartment');
  findButton(newRoot, 'Collapse sidebar')?.click();
  harness.detectChanges();
  expect(newRoot.querySelector('.shell-sidebar.is-collapsed')).not.toBeNull();
  findButton(newRoot, 'Expand sidebar')?.click();
  harness.detectChanges();

  findButton(newRoot, 'Account and appearance')?.click();
  harness.detectChanges();
  expect(document.querySelector('.ib-profile-popover[role="dialog"]')).not.toBeNull();
  findButton(newRoot, 'Account and appearance')?.click();
  harness.detectChanges();

  findButton(newRoot, 'Open menu')?.click();
  harness.detectChanges();
  expect(document.querySelector('.ib-sheet-drawer')).not.toBeNull();
  findButton(document, 'Close menu')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('.ib-sheet-drawer')).toBeNull();
  });

  // Sign out from the account popover bypassing discard guard
  findButton(newRoot, 'Account and appearance')?.click();
  harness.detectChanges();
  findButton(document, 'Sign out of Society')?.click();
  await vi.waitFor(() => expect(router.url).toBe('/sign-in'));
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
});
