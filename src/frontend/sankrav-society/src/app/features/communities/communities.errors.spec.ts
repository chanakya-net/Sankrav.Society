import { HttpErrorResponse } from '@angular/common/http';
import { CsrfTokenFetchError } from '../../core/communities-api';
import {
  extractErrorCode,
  extractErrorFields,
  extractHttpStatus,
  findDuplicateNameKeys,
  isAmbiguousTransportError,
  isAntiforgeryError,
  isCsrfTokenFetchError,
  isUnitExistsError,
  mapAddOwnersErrorKey,
  mapCreateErrorKey,
  mapCreateServerFieldErrors,
  mapOwnerServerFieldErrors,
  mapRenameErrorKey,
  normalizeCommunityId,
  shortCommunityRef,
  sortCommunities,
  upsertCommunitySummary,
} from './communities.errors';

const httpErr = (status: number, code?: string, fields?: readonly string[]) =>
  new HttpErrorResponse({
    status,
    error: code || fields ? { ...(code ? { code } : {}), ...(fields ? { fields } : {}) } : null,
  });

it('extracts error codes, fields, HTTP status and recognizes CSRF, ambiguous, and UnitExists errors', () => {
  expect(extractErrorCode(new Error('plain'))).toBeNull();
  expect(extractErrorCode(httpErr(503))).toBeNull();
  expect(extractErrorCode(httpErr(403, 'Community.Csrf'))).toBe('Community.Csrf');

  expect(extractErrorFields(new Error('plain'))).toEqual([]);
  expect(extractErrorFields(httpErr(400))).toEqual([]);
  expect(extractErrorFields(httpErr(400, 'Community.InvalidOwners', ['owners[0].mobile', '']))).toEqual([
    'owners[0].mobile',
  ]);

  expect(extractHttpStatus(new Error('plain'))).toBe(0);
  expect(extractHttpStatus(httpErr(409))).toBe(409);
  expect(isAmbiguousTransportError(new Error('offline'))).toBe(true);
  expect(isAmbiguousTransportError(httpErr(201))).toBe(true);
  expect(isAmbiguousTransportError(httpErr(408))).toBe(true);
  expect(isAmbiguousTransportError(httpErr(503))).toBe(true);
  expect(isAmbiguousTransportError(httpErr(400))).toBe(false);
  const csrfFetchErr = new CsrfTokenFetchError(httpErr(503));
  expect(isCsrfTokenFetchError(csrfFetchErr)).toBe(true);
  expect(isAmbiguousTransportError(csrfFetchErr)).toBe(false);
  expect(extractHttpStatus(csrfFetchErr)).toBe(503);
  expect(extractHttpStatus(new CsrfTokenFetchError(new Error('offline')))).toBe(0);

  expect(isAntiforgeryError(httpErr(403, 'Community.Csrf'))).toBe(true);
  expect(isAntiforgeryError(httpErr(403, 'Antiforgery.Invalid'))).toBe(true);
  expect(isAntiforgeryError(httpErr(403, 'Community.Forbidden'))).toBe(false);
  expect(isUnitExistsError(httpErr(409, 'Community.UnitExists'))).toBe(true);
  expect(isUnitExistsError(httpErr(409, 'Community.Conflict'))).toBe(false);
});

it('maps create, add-owners, and rename error keys and indexed owner field errors', () => {
  expect(mapCreateErrorKey(httpErr(400))).toBe('communities.errors.createValidation');
  expect(mapCreateErrorKey(httpErr(400, 'Community.InvalidOwners', ['owners[0].mobile']))).toBe(
    'communities.errors.ownersValidation',
  );
  expect(mapCreateErrorKey(httpErr(403, 'Community.Csrf'))).toBe('communities.errors.antiforgery');
  expect(mapCreateErrorKey(httpErr(409))).toBe('communities.errors.createConflict');
  expect(mapCreateErrorKey(httpErr(409, 'Community.UnitExists', ['owners[0].unitNumber']))).toBe(
    'communities.errors.ownersUnitExists',
  );
  expect(mapCreateErrorKey(httpErr(408))).toBe('communities.errors.createAmbiguous');
  expect(mapCreateErrorKey(httpErr(503))).toBe('communities.errors.createAmbiguous');
  expect(mapCreateErrorKey(httpErr(422))).toBe('communities.errors.createFailed');

  expect(mapAddOwnersErrorKey(httpErr(400, 'Community.InvalidOwners'))).toBe('communities.errors.ownersValidation');
  expect(mapAddOwnersErrorKey(httpErr(403, 'Community.Csrf'))).toBe('communities.errors.antiforgery');
  expect(mapAddOwnersErrorKey(httpErr(409, 'Community.UnitExists'))).toBe('communities.errors.ownersUnitExists');
  expect(mapAddOwnersErrorKey(httpErr(409, 'Community.RequestConflict'))).toBe('communities.errors.addOwnersConflict');
  expect(mapAddOwnersErrorKey(httpErr(408))).toBe('communities.errors.addOwnersAmbiguous');
  expect(mapAddOwnersErrorKey(httpErr(503))).toBe('communities.errors.addOwnersAmbiguous');
  expect(mapAddOwnersErrorKey(httpErr(422))).toBe('communities.errors.addOwnersFailed');

  expect(mapRenameErrorKey(httpErr(400))).toBe('communities.errors.renameValidation');
  expect(mapRenameErrorKey(httpErr(403, 'Community.Csrf'))).toBe('communities.errors.antiforgery');
  expect(mapRenameErrorKey(httpErr(503))).toBe('communities.errors.renameFailed');
});

it('maps server field errors for community fields and indexed owner fields', () => {
  expect(mapCreateServerFieldErrors(httpErr(400))).toEqual({});
  expect(mapCreateServerFieldErrors(httpErr(400, 'Community.Validation'))).toEqual({});
  expect(mapCreateServerFieldErrors(httpErr(400, 'Community.InvalidOwners', ['owners[0].mobile']))).toEqual({});
  expect(mapCreateServerFieldErrors(httpErr(400, 'Community.Validation', ['contactEmail', 'pinCode']))).toEqual({
    contactEmail: 'communities.validation.emailInvalid',
    pinCode: 'communities.validation.pinInvalid',
  });
  expect(mapCreateServerFieldErrors(httpErr(400, 'Community.NameInvalid'))).toEqual({
    name: 'communities.validation.nameInvalidChars',
  });
  expect(mapCreateServerFieldErrors(httpErr(400, 'Community.AddressInvalid'))).toEqual({
    address: 'communities.validation.addressInvalidChars',
  });
  expect(mapCreateServerFieldErrors(httpErr(400, 'Community.StateCodeInvalid'))).toEqual({
    stateCode: 'communities.validation.stateInvalid',
  });
  expect(mapCreateServerFieldErrors(httpErr(400, 'Community.PinCodeInvalid'))).toEqual({
    pinCode: 'communities.validation.pinInvalid',
  });
  expect(mapCreateServerFieldErrors(httpErr(400, 'Community.ContactPhoneInvalid'))).toEqual({
    contactPhone: 'communities.validation.phoneInvalid',
  });
  expect(mapCreateServerFieldErrors(httpErr(400, 'Community.ContactEmailInvalid'))).toEqual({
    contactEmail: 'communities.validation.emailInvalid',
  });

  expect(mapOwnerServerFieldErrors(httpErr(400))).toEqual([]);
  expect(
    mapOwnerServerFieldErrors(
      httpErr(400, 'Community.InvalidOwners', [
        'owners[0].unitNumber',
        'owners[1].ownerName',
        'owners[2].mobile',
        'owners[3].email',
        'owners',
        'invalidPath',
      ]),
    ),
  ).toEqual([
    { index: 0, field: 'unitNumber', messageKey: 'communities.validation.ownerUnitInvalid' },
    { index: 1, field: 'ownerName', messageKey: 'communities.validation.ownerNameInvalid' },
    { index: 2, field: 'mobile', messageKey: 'communities.validation.phoneInvalid' },
    { index: 3, field: 'email', messageKey: 'communities.validation.emailInvalid' },
  ]);
  expect(
    mapOwnerServerFieldErrors(httpErr(409, 'Community.UnitExists', ['owners[0].unitNumber'])),
  ).toEqual([{ index: 0, field: 'unitNumber', messageKey: 'communities.validation.ownerUnitExists' }]);
});

it('normalizes IDs, generates stable references, sorts, upserts and finds duplicate names', () => {
  expect(normalizeCommunityId('  ABCD-1234 ')).toBe('abcd-1234');
  expect(shortCommunityRef('11111111-2222-4333-8444-555555555555')).toBe('11111111');
  expect(shortCommunityRef('---')).toBe('---');

  const sorted = sortCommunities([
    { id: 'b', name: 'Sri Sai', roles: ['Owner'] },
    { id: 'a', name: 'Sri Sai', roles: ['Administrator'] },
    { id: 'c', name: 'Alpha', roles: ['Renter'] },
  ]);
  expect(sorted.map(x => x.id)).toEqual(['c', 'a', 'b']);

  const upserted = upsertCommunitySummary(
    [{ id: '11111111-1111-4111-8111-111111111111', name: 'Old', roles: ['Administrator'] }],
    { id: '11111111-1111-4111-8111-111111111111'.toUpperCase(), name: 'New', roles: ['Administrator'] },
  );
  expect(upserted).toHaveLength(1);
  expect(upserted[0].name).toBe('New');

  const dups = findDuplicateNameKeys([
    { id: '1', name: 'Sri Sai', roles: ['Administrator'] },
    { id: '2', name: ' sri sai ', roles: ['Owner'] },
    { id: '3', name: 'Unique', roles: ['Renter'] },
  ]);
  expect(dups.has('sri sai')).toBe(true);
  expect(dups.has('unique')).toBe(false);
});
