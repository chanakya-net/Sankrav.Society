import type {
  CommunityDetail,
  CommunitySummary,
  CreateCommunityRequest,
  RenameCommunityRequest,
} from '@sankrav.society/api';
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { switchMap, type Observable } from 'rxjs';
import { Login } from './login';

@Injectable({ providedIn: 'root' })
export class CommunitiesApi {
  private readonly http = inject(HttpClient);
  private readonly login = inject(Login);

  list(): Observable<readonly CommunitySummary[]> {
    return this.http.get<readonly CommunitySummary[]>('/api/communities');
  }

  getDetail(id: string): Observable<CommunityDetail> {
    return this.http.get<CommunityDetail>(`/api/communities/${encodeURIComponent(id)}`);
  }

  create(request: CreateCommunityRequest): Observable<CommunityDetail> {
    return this.login.csrfToken().pipe(
      switchMap(token =>
        this.http.post<CommunityDetail>('/api/communities', request, {
          headers: { 'X-CSRF': token },
        }),
      ),
    );
  }

  rename(id: string, request: RenameCommunityRequest): Observable<CommunityDetail> {
    return this.login.csrfToken().pipe(
      switchMap(token =>
        this.http.patch<CommunityDetail>(`/api/communities/${encodeURIComponent(id)}`, request, {
          headers: { 'X-CSRF': token },
        }),
      ),
    );
  }
}
