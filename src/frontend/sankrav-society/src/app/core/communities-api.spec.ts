import type {
  AddCommunityOwnersRequest,
  CommunityDetail,
  CommunityOwnersPage,
  CommunitySummary,
  CreateCommunityRequest,
} from '@sankrav.society/api';
import { HttpClient, HttpErrorResponse, type HttpParams } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, throwError } from 'rxjs';
import { appConfig } from '../app.config';
import { CommunitiesApi, CsrfTokenFetchError } from './communities-api';
import { Login } from './login';

function setup() {
  const get = vi.fn();
  const post = vi.fn();
  const patch = vi.fn();
  const put = vi.fn();
  TestBed.configureTestingModule({
    providers: [...appConfig.providers, { provide: HttpClient, useValue: { get, post, patch, put } }],
  });
  return { api: TestBed.inject(CommunitiesApi), login: TestBed.inject(Login), get, post, patch, put };
}

it('lists communities, loads encoded detail, and loads paged community owners with query params', async () => {
  const { api, get } = setup();
  const listResponse: readonly CommunitySummary[] = [
    { id: 'c1', name: 'Sri Sai Avenue', roles: ['Administrator'] },
  ];
  const detailResponse: CommunityDetail = {
    id: 'c1/a',
    name: 'Sri Sai Avenue',
    roles: ['Administrator'],
    version: 2,
    canRename: true,
  };
  const ownersResponse: CommunityOwnersPage = {
    totalCount: 2,
    filteredCount: 1,
    items: [{ unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '+919876543210', email: null, monthlyMaintenance: null }],
    nextCursor: 'A-101',
  };
  get
    .mockReturnValueOnce(of(listResponse))
    .mockReturnValueOnce(of(detailResponse))
    .mockReturnValueOnce(of(ownersResponse))
    .mockReturnValueOnce(of(ownersResponse));

  expect(await firstValueFrom(api.list())).toEqual(listResponse);
  expect(get).toHaveBeenCalledWith('/api/communities');

  expect(await firstValueFrom(api.getDetail('c1/a'))).toEqual(detailResponse);
  expect(get).toHaveBeenCalledWith('/api/communities/c1%2Fa');

  expect(await firstValueFrom(api.listOwners('c1/a'))).toEqual(ownersResponse);
  expect(get).toHaveBeenCalledWith('/api/communities/c1%2Fa/owners');

  expect(
    await firstValueFrom(api.listOwners('c1/a', { limit: 25, after: 'A-100', q: ' rao ' })),
  ).toEqual(ownersResponse);
  const lastCall = get.mock.calls[3];
  expect(lastCall[0]).toBe('/api/communities/c1%2Fa/owners');
  const params = (lastCall[1] as { params: HttpParams }).params;
  expect(params.get('limit')).toBe('25');
  expect(params.get('after')).toBe('A-100');
  expect(params.get('q')).toBe('rao');
});

it('sends maintenance writes with antiforgery headers and keeps flat numbers out of the URL', async () => {
  const { api, get, put } = setup();
  get.mockReturnValue(of({ token: 'csrf-123' }));
  const headers = { 'X-CSRF': 'csrf-123' };
  const result = { filledCount: 1, keptCount: 1, kept: [{ unitNumber: 'B/2', amount: 3500 }] };
  put.mockReturnValueOnce(of(result)).mockReturnValueOnce(of({ unitNumber: 'B/2', amount: null }));

  expect(await firstValueFrom(api.fillMaintenance('c1/a', { amount: 2500 }))).toEqual(result);
  expect(put).toHaveBeenLastCalledWith('/api/communities/c1%2Fa/maintenance', { amount: 2500 }, { headers });

  await firstValueFrom(api.setUnitMaintenance('c1/a', { unitNumber: 'B/2', amount: null }));
  expect(put).toHaveBeenLastCalledWith(
    '/api/communities/c1%2Fa/units/maintenance',
    { unitNumber: 'B/2', amount: null },
    { headers },
  );
});

it('sends X-CSRF and X-Session-Tag on writes and wraps CSRF fetch errors', async () => {
  const { api, login, get, post, patch } = setup();
  const detail: CommunityDetail = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Sri Sai Avenue',
    roles: ['Administrator'],
    version: 1,
    canRename: true,
  };
  const sessionTag = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  get.mockReturnValueOnce(of({ authenticated: true, sessionTag }));
  await login.check();

  get.mockReturnValueOnce(of([]));
  await firstValueFrom(api.list());
  expect(get).toHaveBeenCalledWith('/api/communities', { headers: { 'X-Session-Tag': sessionTag } });

  get.mockReturnValueOnce(of(detail));
  await firstValueFrom(api.getDetail('c1/a'));
  expect(get).toHaveBeenCalledWith('/api/communities/c1%2Fa', { headers: { 'X-Session-Tag': sessionTag } });

  get.mockReturnValueOnce(of({ totalCount: 0, filteredCount: 0, items: [], nextCursor: null }));
  await firstValueFrom(api.listOwners('c1/a', { limit: 10 }));
  const taggedOwnersCall = get.mock.calls.at(-1) as [string, { headers: Record<string, string>; params: HttpParams }];
  expect(taggedOwnersCall[0]).toBe('/api/communities/c1%2Fa/owners');
  expect(taggedOwnersCall[1].headers).toEqual({ 'X-Session-Tag': sessionTag });
  expect(taggedOwnersCall[1].params.get('limit')).toBe('10');

  get.mockReturnValue(of({ token: 'csrf-123' }));
  post.mockReturnValue(of(detail));
  patch.mockReturnValue(of({ ...detail, name: 'Sri Sai Residency', version: 2 }));

  const headers = { 'X-CSRF': 'csrf-123', 'X-Session-Tag': sessionTag };
  const request: CreateCommunityRequest = {
    name: 'Sri Sai Avenue',
    address: 'Plot 12, Gachibowli, Hyderabad',
    stateCode: 'IN-TG',
    pinCode: '500032',
    contactPhone: '+919876543210',
    contactEmail: 'Office@SriSai.org',
    requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    owners: [{ unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '+919876543210', email: null }],
  };

  expect(await firstValueFrom(api.create(request))).toEqual(detail);
  expect(post).toHaveBeenCalledWith('/api/communities', request, { headers });

  const ownersRequest: AddCommunityOwnersRequest = {
    requestId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    owners: [{ unitNumber: 'B-204', ownerName: 'Ravi Kumar', mobile: '+919876543211', email: 'ravi@example.com' }],
  };
  expect(await firstValueFrom(api.addOwners('c1/a', ownersRequest))).toEqual(detail);
  expect(post).toHaveBeenCalledWith('/api/communities/c1%2Fa/owners', ownersRequest, { headers });

  const renamed = await firstValueFrom(api.rename(detail.id, { name: 'Sri Sai Residency', version: 1 }));
  expect(renamed.name).toBe('Sri Sai Residency');
  expect(patch).toHaveBeenCalledWith(
    `/api/communities/${detail.id}`,
    { name: 'Sri Sai Residency', version: 1 },
    { headers },
  );

  get.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));
  await expect(firstValueFrom(api.create(request))).rejects.toBeInstanceOf(CsrfTokenFetchError);
});
