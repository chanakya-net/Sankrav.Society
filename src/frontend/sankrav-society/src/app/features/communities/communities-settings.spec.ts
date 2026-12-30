import type { CommunityDetail, CommunityOwnersPage } from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import {
  EMPTY_OWNERS_PAGE,
  ID_A,
  ID_B,
  fillOwnerRowInputs,
  findButton,
  setField,
  setupCommunitiesTest,
  type MockCommunitiesBackend,
} from '../../../../tests/support/communities-helpers';
import { Login } from '../../core/login';

afterEach(() => {
  TestBed.resetTestingModule();
  document.querySelectorAll('.cdk-overlay-container').forEach(el => el.remove());
});

async function setup(path: string, overrides: Partial<MockCommunitiesBackend> = {}) {
  const context = await setupCommunitiesTest(overrides);
  const { harness } = context;
  await harness.navigateByUrl(`/app/communities/${path}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  const until = (check: () => void) =>
    vi.waitFor(() => {
      harness.detectChanges();
      check();
    });
  return { ...context, root, until };
}

const settingsLink = (scope: string) =>
  document.querySelector<HTMLAnchorElement>(`${scope} a[href$="/settings"]`);

it('keeps the home page to the register and opens settings from the account menu', async () => {
  const { root, router, until } = await setup(ID_A);
  expect(root.querySelector('.summary-dl')).toBeNull();
  for (const moved of ['Add owners', 'Rename community', 'All communities']) {
    expect(findButton(root, moved)).toBeUndefined();
  }

  findButton(root, 'Account and appearance')?.click();
  await until(() => expect(settingsLink('.ib-profile-popover')).not.toBeNull());
  settingsLink('.ib-profile-popover')?.click();
  await until(() => expect(router.url).toBe(`/app/communities/${ID_A}/settings`));
  await until(() => expect(root.querySelector('.summary-dl')?.textContent).toContain('Sri Sai Avenue'));
  expect(document.querySelector('.ib-profile-popover')).toBeNull();
  expect(root.querySelector('.header-crumb__current')?.textContent).toContain('Community settings');
  expect(findButton(root, 'Add owners')).toBeDefined();
  expect(findButton(root, 'Rename community')).toBeDefined();
  expect(root.querySelector('.sidebar-nav [aria-current="page"]')).toBeNull();

  findButton(root, 'Open menu')?.click();
  await until(() => expect(settingsLink('.ib-sheet-drawer')?.getAttribute('aria-current')).toBe('page'));
});

it('offers settings only while a community is open', async () => {
  const { root, until } = await setup('');
  findButton(root, 'Account and appearance')?.click();
  await until(() => expect(document.querySelector('.ib-profile-popover')).not.toBeNull());
  expect(settingsLink('.ib-profile-popover')).toBeNull();
});

it('shows members the workspace details without management actions', async () => {
  const { root, harness } = await setup(ID_B);
  expect(root.textContent).toContain('Contact an administrator');
  await harness.navigateByUrl(`/app/communities/${ID_B}/settings`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.querySelector('.summary-dl')?.textContent).toContain('Lotus Heights');
  expect(root.querySelector('.settings-action')).toBeNull();
  expect(root.textContent).toContain('Contact an administrator');
});

it('shows progress and retries a failed settings load', async () => {
  const pending = new Subject<CommunityDetail>();
  const detail = vi.fn<MockCommunitiesBackend['detail']>(() => pending);
  const { root, harness, until } = await setup(`${ID_A}/settings`, { detail });
  expect(root.textContent).toContain('Loading community details');
  pending.error(new HttpErrorResponse({ status: 503 }));
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.textContent).toContain('Couldn’t load this community right now');
  detail.mockReturnValue(
    of({ id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'], version: 1, canRename: true }),
  );
  findButton(root, 'Retry')?.click();
  await until(() => expect(root.querySelector('.summary-dl')?.textContent).toContain('Sri Sai Avenue'));
});

it('shows the reference that tells same-named communities apart', async () => {
  const roles = ['Administrator'];
  const { root, until } = await setup(`${ID_A}/settings`, {
    list: vi.fn(() =>
      of([
        { id: ID_A, name: 'Sri Sai Avenue', roles },
        { id: ID_B, name: 'Sri Sai Avenue', roles },
      ]),
    ),
  });
  findButton(root, 'Switch community')?.click();
  await until(() => expect(root.querySelector('.summary-dl')?.textContent).toContain('Ref 11111111'));
});

it('protects an unsaved rename when the browser tab closes', async () => {
  const { root, until } = await setup(`${ID_A}/settings`);
  const closeTab = () => {
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    return unload.defaultPrevented;
  };
  findButton(root, 'Rename community')?.click();
  await until(() => expect(document.querySelector('#rename-community-name')).not.toBeNull());
  expect(closeTab()).toBe(false);
  setField(document, '#rename-community-name', 'Lotus');
  expect(closeTab()).toBe(true);
});

it('keeps an owner draft through a failed session check and a failed register read', async () => {
  let failOwners = false;
  let failSession = true;
  const failure = () => throwError(() => new HttpErrorResponse({ status: 503 }));
  const { root, get, until } = await setup(`${ID_A}/settings`, {
    listOwners: vi.fn(() => (failOwners ? failure() : of<CommunityOwnersPage>(EMPTY_OWNERS_PAGE))),
  });
  const form = () => document.querySelector<HTMLElement>('#add-community-owners-form');
  findButton(root, 'Add owners')?.click();
  await until(() => expect(form()).not.toBeNull());
  fillOwnerRowInputs(form() as HTMLElement, 0, {
    unitNumber: 'C-301',
    ownerName: 'Draft Owner',
    mobile: '9876543219',
  });

  const baseGet = get.getMockImplementation();
  get.mockImplementation((url: string, options?: unknown) =>
    (url === '/api/auth/session' && failSession) || !baseGet ? failure() : baseGet(url, options as never),
  );
  await TestBed.inject(Login).revalidate();
  await until(() => expect(root.textContent).toContain('Couldn’t verify your session right now.'));
  expect(form()).toBeNull();
  expect(root.querySelector('.summary-dl')?.textContent).toContain('Unavailable');

  failSession = false;
  failOwners = true;
  findButton(root, 'Retry')?.click();
  await until(() => expect(root.textContent).toContain('Couldn’t load registered flats'));
  expect(form()).toBeNull();

  failOwners = false;
  findButton(root, 'Retry')?.click();
  await until(() => expect(form()?.querySelector('input')?.value).toBe('C-301'));
  expect(root.querySelector('.summary-dl')?.textContent).toContain('0 flats added yet');
});

it('asks only for the flat count, and for resident rows once the home page opens', async () => {
  const listOwners = vi.fn<MockCommunitiesBackend['listOwners']>(() => of({ ...EMPTY_OWNERS_PAGE, totalCount: 7 }));
  const { root, harness, until } = await setup(`${ID_A}/settings`, { listOwners });
  const limits = () => listOwners.mock.calls.map(([, params]) => params?.get('limit'));
  await until(() => expect(root.querySelector('.summary-dl')?.textContent).toContain('7 flats'));
  expect(new Set(limits())).toEqual(new Set(['0']));
  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await until(() => expect(limits().at(-1)).toBe('25'));
});
