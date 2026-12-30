import type { CommunityOwnerRecord, CommunityOwnersPage, UnitMaintenance } from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import {
  DETAIL_A,
  ID_A,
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

/** Home with three flats, backed by the same keep-existing rule as the API. */
async function setup(overrides: Partial<MockCommunitiesBackend> = {}) {
  let rows: readonly CommunityOwnerRecord[] = [3500, 2500.5, null].map((monthlyMaintenance, index) => ({
    unitNumber: `A-10${index + 1}`,
    ownerName: `Resident ${index + 1}`,
    mobile: '+919876543210',
    email: null,
    monthlyMaintenance,
  }));
  const context = await setupCommunitiesTest({
    listOwners: vi.fn(() =>
      of({ totalCount: rows.length, filteredCount: rows.length, items: rows, nextCursor: null }),
    ),
    fillMaintenance: vi.fn((_id: string, { amount }: { amount: number }) => {
      const filledCount = rows.filter(row => row.monthlyMaintenance === null).length;
      const kept = rows
        .filter(row => row.monthlyMaintenance !== null && row.monthlyMaintenance !== amount)
        .map(row => ({ unitNumber: row.unitNumber, amount: row.monthlyMaintenance ?? 0 }));
      rows = rows.map(row => ({ ...row, monthlyMaintenance: row.monthlyMaintenance ?? amount }));
      return of({ filledCount, keptCount: kept.length, kept });
    }),
    setUnitMaintenance: vi.fn((_id: string, body: UnitMaintenance) => of(body)),
    ...overrides,
  });
  const { harness, backend } = context;
  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  const until = (check: () => void) =>
    vi.waitFor(() => {
      harness.detectChanges();
      check();
    });
  const open = async (button: string, form: string) => {
    findButton(root, button)?.click();
    await until(() => expect(document.querySelector(form)).not.toBeNull());
  };
  const press = (name: string) => {
    findButton(document.querySelector('.ib-modal__footer') as HTMLElement, name)?.click();
    harness.detectChanges();
  };
  return { ...context, backend, root, until, open, press };
}

const FILL_FORM = '#fill-maintenance-form';
const FLAT_FORM = '#flat-maintenance-form';

it('fills only unset flats, then lists and highlights the flats that were not overwritten', async () => {
  const { root, backend, open, press, until } = await setup();
  expect(root.textContent).toContain('₹3,500');
  expect(root.textContent).toContain('₹2,500.50');
  expect(root.textContent).toContain('Not set');

  await open('Set same amount for all', FILL_FORM);
  press('Fill flats');
  expect(document.querySelector('#fill-maintenance-amount-error')?.textContent).toContain('Enter an amount.');
  expect(backend.fillMaintenance).not.toHaveBeenCalled();

  setField(document, '#fill-maintenance-amount', '3,000');
  press('Fill flats');
  await until(() => expect(document.querySelector('.fill-summary')?.textContent).toContain('1 flat was filled.'));
  const listed = Array.from(document.querySelectorAll('.kept-list__item')).map(item => item.textContent);
  expect(listed).toHaveLength(2);
  expect(listed[0]).toContain('A-101');
  expect(listed[0]).toContain('kept ₹3,500');
  await until(() => expect(document.activeElement?.textContent).toContain('Done'));
  press('Done');

  await until(() => expect(document.querySelector('.fill-summary')).toBeNull());
  expect(root.querySelectorAll('.register-row--kept')).toHaveLength(2);
  expect(root.querySelector('.register-row--kept')?.textContent).toContain('Not overwritten');
  expect(root.querySelector('.register-kept')?.textContent).toContain('2 flats already had a different amount');
  expect(root.textContent).toContain('₹3,000');

  await openReviewAgain(root, until);
  press('Done');
  findButton(root, 'Dismiss')?.click();
  await until(() => expect(root.querySelector('.register-row--kept')).toBeNull());
  expect(root.querySelector('.register-kept')).toBeNull();
});

async function openReviewAgain(root: HTMLElement, until: (check: () => void) => Promise<void>): Promise<void> {
  findButton(root, 'View list')?.click();
  await until(() => expect(document.querySelectorAll('.kept-list__item')).toHaveLength(2));
}

it('says so when nothing was filled and no amount differs', async () => {
  const { root, open, press, until } = await setup({
    fillMaintenance: vi.fn(() => of({ filledCount: 0, keptCount: 0, kept: [] })),
  });
  await open('Set same amount for all', FILL_FORM);
  setField(document, '#fill-maintenance-amount', '3000');
  press('Fill flats');
  await until(() => expect(document.body.textContent).toContain('every flat already has an amount'));
  expect(document.body.textContent).toContain('No flat had a different amount.');
  press('Done');
  // With nothing kept there is no banner to dismiss, so differing rows must not be highlighted either.
  await until(() => expect(document.querySelector('.fill-summary')).toBeNull());
  expect(root.querySelector('.register-row--kept')).toBeNull();
});

it('edits one kept flat, removes its highlight, and clears another flat with a blank amount', async () => {
  const { root, backend, open, press, until } = await setup();
  await open('Set same amount for all', FILL_FORM);
  setField(document, '#fill-maintenance-amount', '3000');
  press('Fill flats');
  await until(() => expect(document.querySelector('.fill-summary')).not.toBeNull());
  press('Done');

  await open('maintenance for flat A-101', FLAT_FORM);
  expect(document.querySelector<HTMLInputElement>('#flat-maintenance-amount')?.value).toBe('3500');
  setField(document, '#flat-maintenance-amount', '12,50');
  press('Save');
  expect(document.querySelector('#flat-maintenance-amount-error')).not.toBeNull();
  setField(document, '#flat-maintenance-amount', '4000');
  press('Save');
  await until(() => expect(document.querySelector(FLAT_FORM)).toBeNull());
  expect(backend.setUnitMaintenance).toHaveBeenLastCalledWith(ID_A, { unitNumber: 'A-101', amount: 4000 });
  await until(() => expect(root.querySelectorAll('.register-row--kept')).toHaveLength(1));
  expect(root.textContent).toContain('1 flat already had a different amount');
  expect(document.body.textContent).toContain('Saved monthly maintenance for flat A-101.');

  await open('maintenance for flat A-102', FLAT_FORM);
  setField(document, '#flat-maintenance-amount', ' ');
  press('Save');
  await until(() => expect(root.textContent).toContain('Not set'));
  expect(backend.setUnitMaintenance).toHaveBeenLastCalledWith(ID_A, { unitNumber: 'A-102', amount: null });
});

it('closes an unchanged flat without saving and shows a save failure in the dialog', async () => {
  const { backend, open, press, until } = await setup({
    setUnitMaintenance: vi.fn(() => throwError(() => new HttpErrorResponse({ status: 503 }))),
  });
  await open('maintenance for flat A-101', FLAT_FORM);
  press('Save');
  await until(() => expect(document.querySelector(FLAT_FORM)).toBeNull());
  expect(backend.setUnitMaintenance).not.toHaveBeenCalled();

  await open('maintenance for flat A-101', FLAT_FORM);
  setField(document, '#flat-maintenance-amount', '1');
  press('Save');
  await until(() => expect(document.querySelector(FLAT_FORM)?.textContent).toContain('It is safe to try again.'));
});

it.each([
  ['Set same amount for all', FILL_FORM, '#fill-maintenance-amount'],
  ['maintenance for flat A-101', FLAT_FORM, '#flat-maintenance-amount'],
])('confirms before discarding an unsaved amount from "%s", including on navigation', async (button, form, field) => {
  const { router, open, press, until } = await setup();
  await open(button, form);
  setField(document, field, '99');
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  press('Cancel');
  await until(() => expect(findButton(document, 'Keep editing')).toBeDefined());
  findButton(document, 'Keep editing')?.click();
  await until(() => expect(findButton(document, 'Keep editing')).toBeUndefined());
  expect(document.querySelector<HTMLInputElement>(field)?.value).toBe('99');

  const leaving = router.navigate(['/app/communities']);
  await until(() => expect(document.body.textContent).toContain('Your maintenance amount has not been saved.'));
  findButton(document, 'Keep editing')?.click();
  expect(await leaving).toBe(false);

  press('Cancel');
  await until(() => expect(findButton(document, 'Discard changes')).toBeDefined());
  findButton(document, 'Discard changes')?.click();
  await until(() => expect(document.querySelector(form)).toBeNull());
  expect(await router.navigate(['/app/communities'])).toBe(true);
});

it('hides an open dialog while the session is checked, offers a retry and keeps the draft', async () => {
  const { get, open, until } = await setup();
  const login = TestBed.inject(Login);
  const sessionTag = login.sessionTag() ?? '';
  await open('maintenance for flat A-101', FLAT_FORM);
  setField(document, '#flat-maintenance-amount', '99');

  const baseGet = get.getMockImplementation();
  const check = new Subject<{ authenticated: boolean; sessionTag: string }>();
  let failing = true;
  get.mockImplementation((url: string, options?: unknown) => {
    if (url !== '/api/auth/session') {
      return baseGet ? baseGet(url, options as never) : throwError(() => new HttpErrorResponse({ status: 404 }));
    }
    return failing ? throwError(() => new HttpErrorResponse({ status: 503 })) : check;
  });
  await login.revalidate();
  await until(() => expect(document.querySelector('app-session-check-notice')?.textContent).toContain('Retry'));
  expect(document.querySelector(FLAT_FORM)).toBeNull();

  failing = false;
  findButton(document.querySelector('app-session-check-notice') as HTMLElement, 'Retry')?.click();
  await until(() =>
    expect(document.querySelector('app-session-check-notice')?.textContent).toContain('Verifying your session...'),
  );
  check.next({ authenticated: true, sessionTag });
  check.complete();
  await until(() =>
    expect(document.querySelector<HTMLInputElement>('#flat-maintenance-amount')?.value).toBe('99'),
  );
});

it('counts kept flats beyond the listed ones and highlights them in the register', async () => {
  const { root, open, press, until } = await setup({
    fillMaintenance: vi.fn(() =>
      of({ filledCount: 1, keptCount: 501, kept: [{ unitNumber: 'A-101', amount: 3500 }] }),
    ),
  });
  await open('Set same amount for all', FILL_FORM);
  setField(document, '#fill-maintenance-amount', '3000');
  press('Fill flats');
  await until(() => expect(document.body.textContent).toContain('And 500 more, highlighted in the register.'));
  press('Done');
  await until(() => expect(root.querySelector('.register-kept')?.textContent).toContain('501 flats'));
  // A-102 was not in the list, yet its amount shows that the fill left it alone.
  expect(root.querySelectorAll('.register-row--kept')).toHaveLength(2);

  await open('maintenance for flat A-101', FLAT_FORM);
  setField(document, '#flat-maintenance-amount', '4000');
  press('Save');
  await until(() => expect(root.querySelector('.register-kept')?.textContent).toContain('500 flats'));
  expect(findButton(root, 'View list')).toBeUndefined();
  expect(findButton(root, 'Dismiss')).toBeDefined();
});

it('closes the fill dialog without a review when administrator access was revoked', async () => {
  const detail = vi.fn<MockCommunitiesBackend['detail']>(() => of(DETAIL_A));
  const { root, open, press, until } = await setup({
    detail,
    fillMaintenance: vi.fn(() =>
      throwError(() => new HttpErrorResponse({ status: 403, error: { code: 'Community.Denied' } })),
    ),
  });
  await open('Set same amount for all', FILL_FORM);
  setField(document, '#fill-maintenance-amount', '3000');
  detail.mockReturnValue(of({ ...DETAIL_A, roles: ['Owner'], canRename: false }));
  press('Fill flats');
  await until(() => expect(document.querySelector('.ib-modal__footer')).toBeNull());
  expect(document.querySelector('.fill-summary')).toBeNull();
  expect(root.textContent).toContain('Contact an administrator');
});

it('hides the flat number and its saved notice until register access is verified again', async () => {
  const { root, backend, open, press, until } = await setup();
  await open('maintenance for flat A-101', FLAT_FORM);
  setField(document, '#flat-maintenance-amount', '4000');
  press('Save');
  await until(() => expect(document.body.textContent).toContain('Saved monthly maintenance for flat A-101.'));
  await open('maintenance for flat A-101', FLAT_FORM);

  const register = new Subject<CommunityOwnersPage>();
  vi.mocked(backend.listOwners).mockReturnValue(register);
  // The session check succeeds here, so only the pending register read keeps details hidden.
  await TestBed.inject(Login).revalidate();
  await until(() => expect(document.querySelector(FLAT_FORM)).toBeNull());
  expect(document.querySelector('app-session-check-notice')).not.toBeNull();
  expect(root.textContent).not.toContain('A-101');
  expect(document.body.textContent).not.toContain('A-101');

  register.next({ totalCount: 0, filteredCount: 0, items: [], nextCursor: null });
  await until(() => expect(document.querySelector(FLAT_FORM)).not.toBeNull());
});
