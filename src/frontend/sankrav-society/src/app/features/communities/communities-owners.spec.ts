import type { CommunityDetail } from '@sankrav.society/api';
import { HttpErrorResponse } from '@angular/common/http';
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

afterEach(() => {
  TestBed.resetTestingModule();
  document.querySelectorAll('.cdk-overlay-container').forEach(el => el.remove());
});

it('handles Finish dialog (dismiss and Continue) with zero writes before saving', async () => {
  const createMock = vi.fn(() => of(DETAIL_A));
  const { harness } = await setupCommunitiesTest({ create: createMock });
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  findButton(root, 'Next')?.click();
  harness.detectChanges();
  expect(document.activeElement?.id).toBe('create-community-name');
  expect(createMock).not.toHaveBeenCalled();

  fillValidCreateForm(root);
  harness.detectChanges();

  findButton(root, 'Finish')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.body.textContent).toContain('No residents added yet');
    expect(document.body.textContent).toContain('Would you like to add owners now?');
  });
  findButton(document, 'Close')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.body.textContent).not.toContain('Would you like to add owners now?');
  });
  expect(createMock).not.toHaveBeenCalled();

  findButton(root, 'Finish')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Continue')).toBeDefined();
  });
  findButton(document, 'Continue')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(createMock).not.toHaveBeenCalled();
  expect(root.textContent).toContain('Sri Sai Avenue');
  expect(root.textContent).toContain('up to 100 flats');
});

it('validates step 2 owners, preserves rows on Back hiding Finish, and submits once', async () => {
  const payloads: unknown[] = [];
  const createMock = vi.fn((body: unknown) => {
    payloads.push(body);
    return of(DETAIL_A);
  });
  const { harness, router } = await setupCommunitiesTest({ create: createMock });
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  fillValidCreateForm(root);
  findButton(root, 'Next')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();

  findButton(root, 'Save')?.click();
  harness.detectChanges();
  expect(root.textContent).toContain('Add at least one flat and owner before saving.');

  fillOwnerRowInputs(root, 0, { unitNumber: 'A-101', ownerName: '', mobile: '' });
  findButton(root, 'Add another owner')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(root, 'Save')?.click();
  harness.detectChanges();
  expect(root.textContent).toContain('Enter the owner’s name.');
  expect(root.textContent).toContain('Enter a mobile number.');

  fillOwnerRowInputs(root, 0, { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '98765 43210' });
  fillOwnerRowInputs(root, 1, {
    unitNumber: 'a-101',
    ownerName: 'Ravi Kumar',
    mobile: '98765 43210',
    email: 'ravi@example.com',
  });
  harness.detectChanges();
  expect(root.textContent).toContain('Duplicate flat or house number in this batch.');

  findButton(root, 'Back')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(findButton(root, 'Finish')).toBeUndefined();
  expect(root.textContent).toContain('2 flats ready in step 2');

  findButton(root, 'Next')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  fillOwnerRowInputs(root, 1, {
    unitNumber: 'B-204',
    ownerName: 'Ravi Kumar',
    mobile: '98765 43211',
    email: 'ravi@example.com',
  });
  findButton(root, 'Add another owner')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(root, 'Remove flat 3')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.querySelectorAll('tr.owner-row')).toHaveLength(2);

  findButton(root, 'Save')?.click();
  await vi.waitFor(() => expect(router.url).toBe(`/app/communities/${ID_A}`));
  await harness.fixture.whenStable();
  harness.detectChanges();

  expect(payloads).toHaveLength(1);
  expect((payloads[0] as Record<string, unknown>)['owners']).toEqual([
    { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '+919876543210', email: null },
    { unitNumber: 'B-204', ownerName: 'Ravi Kumar', mobile: '+919876543211', email: 'ravi@example.com' },
  ]);
  expect(root.textContent).toContain('Sri Sai Avenue created with 2 flats saved.');
});

const httpErr = (status: number, code?: string, fields?: readonly string[]) =>
  throwError(
    () =>
      new HttpErrorResponse({
        status,
        error: code || fields ? { ...(code ? { code } : {}), ...(fields ? { fields } : {}) } : null,
      }),
  );

it('maps server 400/409 owner errors past skipped empty rows, returns to step 1 on step 1 error, and retries 503', async () => {
  const createMock = vi
    .fn()
    .mockReturnValueOnce(httpErr(400, 'Community.InvalidOwners', ['owners[0].mobile']))
    .mockReturnValueOnce(httpErr(409, 'Community.UnitExists', ['owners[0].unitNumber']))
    .mockReturnValueOnce(httpErr(400, 'Community.ContactEmailInvalid', ['contactEmail']))
    .mockReturnValueOnce(httpErr(503))
    .mockReturnValueOnce(of(DETAIL_A));

  const { harness, router } = await setupCommunitiesTest({ create: createMock });
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  fillValidCreateForm(root);
  findButton(root, 'Next')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();

  findButton(root, 'Add another owner')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  fillOwnerRowInputs(root, 1, { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '9876543210' });
  const row1Inputs = root.querySelectorAll('tr.owner-row')[1].querySelectorAll('input');
  row1Inputs[0].dispatchEvent(new Event('blur'));
  harness.detectChanges();

  findButton(root, 'Save')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(row1Inputs[2].getAttribute('aria-invalid')).toBe('true');

  fillOwnerRowInputs(root, 1, { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '9876543211' });
  harness.detectChanges();
  expect(row1Inputs[2].getAttribute('aria-invalid')).toBeNull();

  findButton(root, 'Save')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.textContent).toContain('already registered in this community');

  fillOwnerRowInputs(root, 1, { unitNumber: 'A-102', ownerName: 'Ananya Rao', mobile: '9876543211' });
  findButton(root, 'Save')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.querySelector('#create-community-email')).not.toBeNull();
  expect(root.textContent).toContain('1 flat ready in step 2');

  findButton(root, 'Next')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(root, 'Save')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(findButton(root, 'Start fresh')).toBeDefined();

  findButton(root, 'Retry same submission')?.click();
  await vi.waitFor(() => expect(router.url).toBe(`/app/communities/${ID_A}`));
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.textContent).toContain('Sri Sai Avenue created with 1 flat saved.');
});

it('clears sole owner row via Remove restoring Finish, supports Start fresh, and enforces 100-row cap', async () => {
  const createMock = vi.fn().mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));
  const { harness } = await setupCommunitiesTest({ create: createMock });
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  fillValidCreateForm(root);
  findButton(root, 'Next')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();

  fillOwnerRowInputs(root, 0, { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '9876543210' });
  harness.detectChanges();
  findButton(root, 'Remove flat 1')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();

  const addBtn = findButton(root, 'Add another owner') as HTMLButtonElement;
  for (let count = 1; count < 100; count++) {
    addBtn.click();
  }
  harness.detectChanges();
  expect(addBtn.disabled).toBe(true);
  expect(root.textContent).toContain('Maximum of 100 flats reached for this save.');

  findButton(root, 'Back')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(findButton(root, 'Finish')).toBeDefined();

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
    expect(findButton(document, 'Discard retry key')).toBeDefined();
  });
  findButton(document, 'Discard retry key')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(root, 'Start fresh')).toBeUndefined();
  });
});

it('saves owners from Community Home with 409/503 recovery, Escape confirm, and beforeunload guard', async () => {
  const pendingSave = new Subject<CommunityDetail>();
  const addOwnersMock = vi
    .fn()
    .mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: { code: 'Community.UnitExists', fields: ['owners[0].unitNumber'] },
          }),
      ),
    )
    .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })))
    .mockReturnValueOnce(pendingSave.asObservable());
  const createMock = vi.fn();

  const { harness, router } = await setupCommunitiesTest({ addOwners: addOwnersMock, create: createMock });
  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  findButton(root, 'Add owners')?.click();
  await vi.waitFor(() => expect(document.querySelector('#add-community-owners-form')).not.toBeNull());
  harness.detectChanges();
  findButton(document, 'Cancel')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('#add-community-owners-form')).toBeNull();
  });

  const addOwnersRow = Array.from(root.querySelectorAll<HTMLButtonElement>('.home-action-row')).find(btn =>
    btn.textContent?.includes('Add owners'),
  );
  addOwnersRow?.click();
  await vi.waitFor(() => expect(document.querySelector('#add-community-owners-form')).not.toBeNull());
  harness.detectChanges();

  const form = document.querySelector<HTMLElement>('#add-community-owners-form') as HTMLElement;
  fillOwnerRowInputs(form, 0, { unitNumber: 'C-301', ownerName: 'Meera Nair', mobile: '98765 43212' });
  harness.detectChanges();

  const beforeUnload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(beforeUnload);
  expect(beforeUnload.defaultPrevented).toBe(true);

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Keep editing')).toBeDefined();
  });
  findButton(document, 'Keep editing')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();

  document.querySelector<HTMLButtonElement>('button[form="add-community-owners-form"]')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(document.body.textContent).toContain('already registered in this community');

  fillOwnerRowInputs(form, 0, { unitNumber: 'C-302', ownerName: 'Meera Nair', mobile: '98765 43212' });
  harness.detectChanges();
  document.querySelector<HTMLButtonElement>('button[form="add-community-owners-form"]')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(document, 'Retry same submission')?.click();
  harness.detectChanges();
  expect(await router.navigate(['/app/communities'])).toBe(false);

  pendingSave.next(DETAIL_A);
  pendingSave.complete();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('#add-community-owners-form')).toBeNull();
  });
  expect(createMock).not.toHaveBeenCalled();
  expect(addOwnersMock).toHaveBeenCalledTimes(3);
  expect(root.textContent).toContain('Saved 1 flat for Sri Sai Avenue.');
});

it('covers Add owners empty validation, CSRF retry, Start fresh, and route CanDeactivate guard', async () => {
  const addOwnersMock = vi
    .fn()
    .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 403, error: { code: 'Community.Csrf' } })))
    .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })))
    .mockReturnValueOnce(of(DETAIL_A));

  const { harness, router } = await setupCommunitiesTest({ addOwners: addOwnersMock });
  await harness.navigateByUrl(`/app/communities/${ID_A}`);
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  findButton(root, 'Add owners')?.click();
  await vi.waitFor(() => expect(document.querySelector('#add-community-owners-form')).not.toBeNull());
  harness.detectChanges();

  document.querySelector<HTMLButtonElement>('button[form="add-community-owners-form"]')?.click();
  harness.detectChanges();
  expect(document.body.textContent).toContain('Add at least one flat and owner before saving.');

  const form = document.querySelector<HTMLElement>('#add-community-owners-form') as HTMLElement;
  fillOwnerRowInputs(form, 0, {
    unitNumber: 'E-501',
    ownerName: 'Kiran Patel',
    mobile: '98765 43219',
    email: 'not-an-email',
  });
  Array.from(form.querySelectorAll('input')).forEach(el => el.dispatchEvent(new Event('blur')));
  harness.detectChanges();
  expect(document.body.textContent).toContain('Enter a valid email address.');

  fillOwnerRowInputs(form, 0, {
    unitNumber: 'E-501',
    ownerName: 'Kiran Patel',
    mobile: '98765 43219',
    email: 'kiran@example.com',
  });
  harness.detectChanges();
  document.querySelector<HTMLButtonElement>('button[form="add-community-owners-form"]')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(document, 'Retry')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  findButton(document, 'Start fresh')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Discard retry key')).toBeDefined();
  });
  findButton(document, 'Discard retry key')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Start fresh')).toBeUndefined();
  });
  document.querySelector<HTMLButtonElement>('button[form="add-community-owners-form"]')?.click();
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(document.querySelector('#add-community-owners-form')).toBeNull();
  });

  findButton(root, 'Add owners')?.click();
  await vi.waitFor(() => expect(document.querySelector('#add-community-owners-form')).not.toBeNull());
  harness.detectChanges();
  const form2 = document.querySelector<HTMLElement>('#add-community-owners-form') as HTMLElement;
  fillOwnerRowInputs(form2, 0, { unitNumber: 'D-401', ownerName: 'Test', mobile: '9876543210' });
  harness.detectChanges();

  const navPromise = router.navigate(['/app/communities']);
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(findButton(document, 'Discard changes')).toBeDefined();
  });
  findButton(document, 'Discard changes')?.click();
  expect(await navPromise).toBe(true);
  expect(router.url).toBe('/app/communities');
});

it('retries complete batch with owners and same requestId if user clicks Back after Step 2 CSRF 403 and clicks Retry', async () => {
  const payloads: Record<string, unknown>[] = [];
  const createMock = vi.fn((body: unknown) => {
    payloads.push(body as Record<string, unknown>);
    return payloads.length === 1 ? httpErr(403, 'Community.Csrf') : of(DETAIL_A);
  });
  const { harness, router } = await setupCommunitiesTest({ create: createMock });
  await harness.navigateByUrl('/app/communities/new');
  await harness.fixture.whenStable();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;

  fillValidCreateForm(root);
  findButton(root, 'Next')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();

  fillOwnerRowInputs(root, 0, { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '98765 43210' });
  findButton(root, 'Save')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(root.textContent).toContain('security token expired');

  // Go Back to step 1 and click banner Retry -> must NOT drop owners!
  findButton(root, 'Back')?.click();
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(findButton(root, 'Finish')).toBeUndefined();
  findButton(root, 'Retry')?.click();
  await vi.waitFor(() => expect(router.url).toBe(`/app/communities/${ID_A}`));
  await harness.fixture.whenStable();
  harness.detectChanges();

  expect(payloads).toHaveLength(2);
  expect(payloads[1]['requestId']).toBe(payloads[0]['requestId']);
  expect(payloads[1]['owners']).toEqual([
    { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '+919876543210', email: null },
  ]);
  expect(root.textContent).toContain('Sri Sai Avenue created with 1 flat saved.');
});
