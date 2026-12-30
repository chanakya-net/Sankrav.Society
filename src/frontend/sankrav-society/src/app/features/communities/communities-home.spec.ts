import type { CommunityDetail } from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import {
  DETAIL_A,
  DETAIL_B,
  ID_A,
  ID_B,
  findButton,
  setField,
  setupCommunitiesTest,
} from '../../../../tests/support/communities-helpers';

afterEach(() => {
  TestBed.resetTestingModule();
  document.querySelectorAll('.cdk-overlay-container').forEach(el => el.remove());
});

it('renders home switcher keyboard navigation, hides Rename for non-admins, and resolves 409 conflicts', async () => {
  const renameMock = vi
    .fn()
    .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409 })))
    .mockReturnValueOnce(of({ ...DETAIL_A, name: 'Sri Sai Residency', version: 3 }));
  const detailMock = vi
    .fn()
    .mockReturnValueOnce(of(DETAIL_B))
    .mockReturnValueOnce(of(DETAIL_A))
    .mockReturnValueOnce(of(DETAIL_A))
    .mockReturnValueOnce(of({ ...DETAIL_A, name: 'Sri Sai Towers', version: 2 }));

  const { harness, router } = await setupCommunitiesTest({ detail: detailMock, rename: renameMock });
  await harness.navigateByUrl(`/app/communities/${ID_B}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  expect(root.textContent).toContain('Lotus Heights');
  expect(findButton(root, 'Rename')).toBeUndefined();
  expect(findButton(root, 'Add owners')).toBeUndefined();

  findButton(root, 'Switch community')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  const menu = document.querySelector<HTMLElement>('[role="menu"]');
  expect(menu).toBeTruthy();
  for (const key of ['ArrowDown', 'ArrowUp', 'End', 'Home']) {
    menu?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  }
  findButton(menu as HTMLElement, 'Sri Sai Avenue')?.click();
  await vi.waitFor(() => expect(router.url).toBe(`/app/communities/${ID_A}`));
  await harness.fixture.whenStable();
  harness.detectChanges();

  expect(findButton(root, 'Rename')).toBeUndefined();
  await harness.navigateByUrl(`/app/communities/${ID_A}/settings`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(root, 'Rename')?.click();
  await vi.waitFor(() => expect(document.querySelector('#rename-community-name')).not.toBeNull());
  harness.detectChanges();

  setField(document.body, '#rename-community-name', 'Sri Sai Residency');
  document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(document.body.textContent).toContain('Sri Sai Towers');

  document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(renameMock).toHaveBeenLastCalledWith(ID_A, { name: 'Sri Sai Residency', version: 2 });
  expect(root.textContent).toContain('Sri Sai Residency');

  root.querySelector<HTMLButtonElement>('button[aria-label="Dismiss notice"]')?.click();
  harness.detectChanges();
  expect(root.querySelector('.communities-notice')).toBeNull();
});

it('handles home loading/error retry, switcher error/retry, Escape/Tab, and menu links', async () => {
  const pendingDetail = new Subject<CommunityDetail>();
  const detailMock = vi
    .fn()
    .mockReturnValueOnce(pendingDetail.asObservable())
    .mockReturnValue(of(DETAIL_A));
  const listMock = vi
    .fn()
    .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })))
    .mockReturnValue(
      of([
        { id: ID_A, name: DETAIL_A.name, roles: DETAIL_A.roles },
        { id: ID_B, name: DETAIL_A.name, roles: DETAIL_B.roles },
      ]),
    );

  const { harness, router } = await setupCommunitiesTest({ detail: detailMock, list: listMock });
  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  expect(root.textContent).toContain('Loading community details');

  pendingDetail.error(new HttpErrorResponse({ status: 503 }));
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(root, 'Retry')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.textContent).toContain('Sri Sai Avenue');

  findButton(root, 'Switch community')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(document.querySelector('[role="menu"]') as HTMLElement, 'Retry')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(document.querySelector('[role="menu"]')?.textContent).toContain('Ref 11111111');

  document.querySelector<HTMLButtonElement>('[role="menuitem"][aria-current="true"]')?.click();
  harness.detectChanges();
  expect(document.querySelector('[role="menu"]')).toBeNull();

  for (const key of ['Escape', 'Tab']) {
    findButton(root, 'Switch community')?.click();
    harness.detectChanges();
    document.querySelector('[role="menu"]')?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    harness.detectChanges();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  }

  findButton(root, 'Switch community')?.click();
  harness.detectChanges();
  findButton(document.querySelector('[role="menu"]') as HTMLElement, 'Add an apartment')?.click();
  await vi.waitFor(() => expect(router.url).toBe('/app/communities/new'));

  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(root, 'Switch community')?.click();
  harness.detectChanges();
  findButton(document.querySelector('[role="menu"]') as HTMLElement, 'All communities')?.click();
  await vi.waitFor(() => expect(router.url).toBe('/app/communities'));
});

it('handles rename validation, unchanged close, Use latest name, beforeunload, and dirty discard confirm', async () => {
  const detailMock = vi
    .fn()
    .mockReturnValueOnce(of(DETAIL_A))
    .mockReturnValueOnce(of({ ...DETAIL_A, name: 'Latest Server Name', version: 2 }));
  const renameMock = vi.fn(() => throwError(() => new HttpErrorResponse({ status: 409 })));

  const { harness } = await setupCommunitiesTest({ detail: detailMock, rename: renameMock });
  await harness.navigateByUrl(`/app/communities/${ID_A}/settings`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  const openRename = async () => {
    findButton(root, 'Rename')?.click();
    await vi.waitFor(() => expect(document.querySelector('#rename-community-name')).not.toBeNull());
    harness.detectChanges();
  };

  await openRename();
  setField(document.body, '#rename-community-name', '   ');
  document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  harness.detectChanges();
  expect(document.body.textContent).toContain('Enter a community name');

  setField(document.body, '#rename-community-name', DETAIL_A.name);
  document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  harness.detectChanges();
  expect(document.querySelector('#rename-community-name')).toBeNull();

  await openRename();
  setField(document.body, '#rename-community-name', 'My Edit');
  document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(document, 'Use latest name')?.click();
  harness.detectChanges();
  expect(document.querySelector<HTMLInputElement>('#rename-community-name')?.value).toBe('Latest Server Name');

  setField(document.body, '#rename-community-name', 'Unsaved Rename');
  harness.detectChanges();
  const beforeUnload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(beforeUnload);
  expect(beforeUnload.defaultPrevented).toBe(true);

  findButton(document, 'Cancel')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Discard changes')).toBeDefined();
  });
  findButton(document, 'Discard changes')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('#rename-community-name')).toBeNull();
  });
});

it('covers switcher toggle/loading state, rename error banner, and route guard discard on dirty rename', async () => {
  const pendingList = new Subject<readonly { id: string; name: string; roles: readonly string[] }[]>();
  const renameMock = vi.fn(() => throwError(() => new HttpErrorResponse({ status: 503 })));
  const { harness, router } = await setupCommunitiesTest({
    list: vi.fn(() => pendingList.asObservable()),
    rename: renameMock,
  });

  await harness.navigateByUrl(`/app/communities/${ID_A}/settings`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  // Open switcher while list is still loading -> shows switcher spinner, then toggle closes it
  const switchBtn = findButton(root, 'Switch community');
  switchBtn?.click();
  harness.detectChanges();
  expect(document.querySelector('[role="menu"]')?.textContent).toContain('Loading communities');
  switchBtn?.click();
  harness.detectChanges();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  pendingList.next([{ id: ID_A, name: DETAIL_A.name, roles: DETAIL_A.roles }]);
  pendingList.complete();

  // Clean cancel closes rename immediately without confirm dialog
  findButton(root, 'Rename')?.click();
  await vi.waitFor(() => expect(document.querySelector('#rename-community-name')).not.toBeNull());
  harness.detectChanges();
  findButton(document, 'Cancel')?.click();
  harness.detectChanges();
  expect(document.querySelector('#rename-community-name')).toBeNull();

  // Open mobile drawer -> close via backdrop
  findButton(root, 'Open menu')?.click();
  harness.detectChanges();
  expect(document.querySelector('.ib-sheet-drawer')).not.toBeNull();
  document.querySelector<HTMLElement>('.ib-modal-backdrop')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('.ib-sheet-drawer')).toBeNull();
  });

  // Open rename -> trigger blur -> submit -> 503 shows renameError banner
  findButton(root, 'Rename')?.click();
  await vi.waitFor(() => expect(document.querySelector('#rename-community-name')).not.toBeNull());
  harness.detectChanges();
  const input = document.querySelector<HTMLInputElement>('#rename-community-name');
  input?.dispatchEvent(new Event('blur'));
  setField(document.body, '#rename-community-name', 'Renamed Failing');
  document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(document.body.textContent).toContain('Couldn’t save the new name');

  // Dirty cancel -> Keep editing keeps dialog open
  findButton(document, 'Cancel')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Keep editing')).toBeDefined();
  });
  findButton(document, 'Keep editing')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(document.querySelector('#rename-community-name')).not.toBeNull();

  // Navigating away while rename dialog is dirty triggers route CanDeactivate discard guard!
  const navPromise = router.navigate(['/app/communities']);
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Discard changes')).toBeDefined();
  });
  findButton(document, 'Discard changes')?.click();
  expect(await navPromise).toBe(true);
  expect(router.url).toBe('/app/communities');
});
