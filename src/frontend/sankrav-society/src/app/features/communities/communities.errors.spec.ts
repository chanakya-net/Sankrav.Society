import { HttpErrorResponse } from '@angular/common/http';
import {
  extractErrorCode,
  extractHttpStatus,
  findDuplicateNameKeys,
  isAntiforgeryError,
  mapCreateErrorKey,
  mapCreateServerFieldErrors,
  mapRenameErrorKey,
  normalizeCommunityId,
  shortCommunityRef,
  sortCommunities,
  upsertCommunitySummary,
} from './communities.errors';

const httpErr = (status: number, code?: string) =>
  new HttpErrorResponse({ status, error: code ? { code } : null });

describe('Communities error and summary helpers', () => {
  it('extracts error codes, HTTP status and recognizes Community.Csrf', () => {
    expect(extractErrorCode(new Error('plain'))).toBeNull();
    expect(extractErrorCode(httpErr(503))).toBeNull();
    expect(extractErrorCode(httpErr(403, 'Community.Csrf'))).toBe('Community.Csrf');
    expect(extractHttpStatus(new Error('plain'))).toBe(0);
    expect(extractHttpStatus(httpErr(409))).toBe(409);
    expect(isAntiforgeryError(httpErr(403, 'Community.Csrf'))).toBe(true);
    expect(isAntiforgeryError(httpErr(403, 'Antiforgery.Invalid'))).toBe(true);
    expect(isAntiforgeryError(httpErr(403, 'Community.Forbidden'))).toBe(false);
  });

  it('maps create and rename error keys including generic 400 and field codes', () => {
    expect(mapCreateErrorKey(httpErr(400))).toBe('communities.errors.createValidation');
    expect(mapCreateErrorKey(httpErr(403, 'Community.Csrf'))).toBe('communities.errors.antiforgery');
    expect(mapCreateErrorKey(httpErr(409))).toBe('communities.errors.createConflict');
    expect(mapCreateErrorKey(httpErr(503))).toBe('communities.errors.createFailed');

    expect(mapRenameErrorKey(httpErr(400))).toBe('communities.errors.renameValidation');
    expect(mapRenameErrorKey(httpErr(403, 'Community.Csrf'))).toBe('communities.errors.antiforgery');
    expect(mapRenameErrorKey(httpErr(503))).toBe('communities.errors.renameFailed');

    expect(mapCreateServerFieldErrors(httpErr(400))).toEqual({});
    expect(mapCreateServerFieldErrors(httpErr(400, 'Community.Validation'))).toEqual({});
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
});
