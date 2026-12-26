import type { CommunityDetail, CommunitySummary, CreateCommunityRequest } from '@sankrav.society/api';
import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of } from 'rxjs';
import { appConfig } from '../app.config';
import { CommunitiesApi } from './communities-api';

function setup() {
  const get = vi.fn();
  const post = vi.fn();
  const patch = vi.fn();
  TestBed.configureTestingModule({
    providers: [...appConfig.providers, { provide: HttpClient, useValue: { get, post, patch } }],
  });
  return { api: TestBed.inject(CommunitiesApi), get, post, patch };
}

describe('CommunitiesApi', () => {
  it('lists communities and loads encoded community detail', async () => {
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
    get.mockReturnValueOnce(of(listResponse)).mockReturnValueOnce(of(detailResponse));

    expect(await firstValueFrom(api.list())).toEqual(listResponse);
    expect(get).toHaveBeenCalledWith('/api/communities');

    expect(await firstValueFrom(api.getDetail('c1/a'))).toEqual(detailResponse);
    expect(get).toHaveBeenCalledWith('/api/communities/c1%2Fa');
  });

  it('fetches CSRF token before POST create and PATCH rename', async () => {
    const { api, get, post, patch } = setup();
    const detail: CommunityDetail = {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Sri Sai Avenue',
      roles: ['Administrator'],
      version: 1,
      canRename: true,
    };
    get.mockReturnValue(of({ token: 'csrf-123' }));
    post.mockReturnValue(of(detail));
    patch.mockReturnValue(of({ ...detail, name: 'Sri Sai Residency', version: 2 }));

    const request: CreateCommunityRequest = {
      name: 'Sri Sai Avenue',
      address: 'Plot 12, Gachibowli, Hyderabad',
      stateCode: 'IN-TG',
      pinCode: '500032',
      contactPhone: '+919876543210',
      contactEmail: 'Office@SriSai.org',
      requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    };

    expect(await firstValueFrom(api.create(request))).toEqual(detail);
    expect(get).toHaveBeenCalledWith('/api/auth/csrf');
    expect(post).toHaveBeenCalledWith('/api/communities', request, { headers: { 'X-CSRF': 'csrf-123' } });

    const renamed = await firstValueFrom(
      api.rename(detail.id, { name: 'Sri Sai Residency', version: 1 }),
    );
    expect(renamed.name).toBe('Sri Sai Residency');
    expect(patch).toHaveBeenCalledWith(
      `/api/communities/${detail.id}`,
      { name: 'Sri Sai Residency', version: 1 },
      { headers: { 'X-CSRF': 'csrf-123' } },
    );
  });
});
