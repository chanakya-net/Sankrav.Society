import type {
  AddCommunityOwnersRequest,
  CommunityDetail,
  CommunityOwnersPage,
  CommunitySummary,
  CreateCommunityRequest,
  FillMaintenanceRequest,
  ListCommunityOwnersQuery,
  MaintenanceFillResult,
  RenameCommunityRequest,
  UnitMaintenance,
} from '@sankrav.society/api';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { catchError, switchMap, throwError, type Observable } from 'rxjs';
import { Login } from './login';

export class CsrfTokenFetchError extends Error {
  constructor(readonly causeError: unknown) {
    super('CSRF token fetch failed');
    this.name = 'CsrfTokenFetchError';
  }
}

@Injectable({ providedIn: 'root' })
export class CommunitiesApi {
  private readonly http = inject(HttpClient);
  private readonly login = inject(Login);

  list(): Observable<readonly CommunitySummary[]> {
    const options = this.readOptions();
    return options
      ? this.http.get<readonly CommunitySummary[]>('/api/communities', options)
      : this.http.get<readonly CommunitySummary[]>('/api/communities');
  }

  getDetail(id: string): Observable<CommunityDetail> {
    const url = `/api/communities/${encodeURIComponent(id)}`;
    const options = this.readOptions();
    return options ? this.http.get<CommunityDetail>(url, options) : this.http.get<CommunityDetail>(url);
  }

  listOwners(id: string, query?: ListCommunityOwnersQuery): Observable<CommunityOwnersPage> {
    let params = new HttpParams();
    if (query?.limit != null) {
      params = params.set('limit', String(query.limit));
    }
    if (query?.after) {
      params = params.set('after', query.after);
    }
    if (query?.q && query.q.trim().length > 0) {
      params = params.set('q', query.q.trim());
    }
    const url = `/api/communities/${encodeURIComponent(id)}/owners`;
    const options = this.readOptions(params.keys().length > 0 ? params : undefined);
    return options
      ? this.http.get<CommunityOwnersPage>(url, options)
      : this.http.get<CommunityOwnersPage>(url);
  }

  private readOptions(
    params?: HttpParams,
  ): { readonly headers?: Record<string, string>; readonly params?: HttpParams } | undefined {
    const tag = this.login.sessionTag();
    const headers = tag ? { 'X-Session-Tag': tag } : undefined;
    if (!headers && !params) {
      return undefined;
    }
    return { ...(headers ? { headers } : {}), ...(params ? { params } : {}) };
  }

  create(request: CreateCommunityRequest): Observable<CommunityDetail> {
    return this.fetchWriteHeaders().pipe(
      switchMap(headers => this.http.post<CommunityDetail>('/api/communities', request, { headers })),
    );
  }

  addOwners(id: string, request: AddCommunityOwnersRequest): Observable<CommunityDetail> {
    return this.fetchWriteHeaders().pipe(
      switchMap(headers =>
        this.http.post<CommunityDetail>(`/api/communities/${encodeURIComponent(id)}/owners`, request, {
          headers,
        }),
      ),
    );
  }

  rename(id: string, request: RenameCommunityRequest): Observable<CommunityDetail> {
    return this.fetchWriteHeaders().pipe(
      switchMap(headers =>
        this.http.patch<CommunityDetail>(`/api/communities/${encodeURIComponent(id)}`, request, {
          headers,
        }),
      ),
    );
  }

  fillMaintenance(id: string, request: FillMaintenanceRequest): Observable<MaintenanceFillResult> {
    const url = `/api/communities/${encodeURIComponent(id)}/maintenance`;
    return this.fetchWriteHeaders().pipe(
      switchMap(headers => this.http.put<MaintenanceFillResult>(url, request, { headers })),
    );
  }

  setUnitMaintenance(id: string, request: UnitMaintenance): Observable<UnitMaintenance> {
    const url = `/api/communities/${encodeURIComponent(id)}/units/maintenance`;
    return this.fetchWriteHeaders().pipe(
      switchMap(headers => this.http.put<UnitMaintenance>(url, request, { headers })),
    );
  }

  private fetchWriteHeaders(): Observable<Record<string, string>> {
    const tag = this.login.sessionTag();
    return this.login.csrfToken().pipe(
      catchError(error => throwError(() => new CsrfTokenFetchError(error))),
      switchMap(token => {
        const headers: Record<string, string> = { 'X-CSRF': token };
        if (tag) {
          headers['X-Session-Tag'] = tag;
        }
        return [headers];
      }),
    );
  }
}
