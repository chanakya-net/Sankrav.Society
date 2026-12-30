import type {
  CommunityDetail,
  CommunityOwnersPage,
  CommunitySummary,
  FillMaintenanceRequest,
  MaintenanceFillResult,
  UnitMaintenance,
} from '@sankrav.society/api';
import { HttpClient, HttpErrorResponse, type HttpParams } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, throwError, type Observable } from 'rxjs';
import { appConfig } from '../../src/app/app.config';

export const ID_A = '11111111-1111-4111-8111-111111111111';
export const ID_B = '22222222-2222-4222-8222-222222222222';

export const DETAIL_A: CommunityDetail = {
  id: ID_A,
  name: 'Sri Sai Avenue',
  roles: ['Administrator'],
  version: 1,
  canRename: true,
};

export const DETAIL_B: CommunityDetail = {
  id: ID_B,
  name: 'Lotus Heights',
  roles: ['Owner', 'Renter', 'CustomRole'],
  version: 2,
  canRename: false,
};

export const EMPTY_OWNERS_PAGE: CommunityOwnersPage = {
  totalCount: 0,
  filteredCount: 0,
  items: [],
  nextCursor: null,
};

export interface MockCommunitiesBackend {
  list: () => Observable<readonly CommunitySummary[]>;
  detail: (id: string) => Observable<CommunityDetail>;
  listOwners: (id: string, params?: HttpParams) => Observable<CommunityOwnersPage>;
  create: (body: unknown) => Observable<CommunityDetail>;
  addOwners: (id: string, body: unknown) => Observable<CommunityDetail>;
  rename: (id: string, body: unknown) => Observable<CommunityDetail>;
  fillMaintenance: (id: string, body: FillMaintenanceRequest) => Observable<MaintenanceFillResult>;
  setUnitMaintenance: (id: string, body: UnitMaintenance) => Observable<UnitMaintenance>;
}

function mockMaintenanceWrites(backend: MockCommunitiesBackend) {
  return vi.fn((url: string, body: unknown): Observable<unknown> => {
    const match = /^\/api\/communities\/([^/]+)\/(units\/)?maintenance$/.exec(url);
    if (!match) {
      return throwError(() => new HttpErrorResponse({ status: 404 }));
    }
    const id = decodeURIComponent(match[1]);
    return match[2]
      ? backend.setUnitMaintenance(id, body as UnitMaintenance)
      : backend.fillMaintenance(id, body as FillMaintenanceRequest);
  });
}

export async function setupCommunitiesTest(overrides: Partial<MockCommunitiesBackend> = {}) {
  let signedIn = true;
  const backend: MockCommunitiesBackend = {
    list: vi.fn(() =>
      of([
        { id: ID_A, name: DETAIL_A.name, roles: DETAIL_A.roles },
        { id: ID_B, name: DETAIL_B.name, roles: DETAIL_B.roles },
      ] satisfies readonly CommunitySummary[]),
    ),
    detail: vi.fn((id: string) => of(id.toLowerCase() === ID_B ? DETAIL_B : DETAIL_A)),
    listOwners: vi.fn(() => of(EMPTY_OWNERS_PAGE)),
    create: vi.fn(() => of(DETAIL_A)),
    addOwners: vi.fn((id: string) => of(id.toLowerCase() === ID_B ? DETAIL_B : DETAIL_A)),
    rename: vi.fn((_id: string, body: unknown) => {
      const payload = body as { name: string; version: number };
      return of({ ...DETAIL_A, name: payload.name, version: payload.version + 1 });
    }),
    fillMaintenance: vi.fn(() => of({ filledCount: 0, keptCount: 0, kept: [] })),
    setUnitMaintenance: vi.fn((_id: string, body: UnitMaintenance) => of(body)),
    ...overrides,
  };

  const get = vi.fn((url: string, options?: { params?: HttpParams }) => {
    if (url === '/api/auth/session') {
      return signedIn
        ? of({ authenticated: true, sessionTag: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
        : throwError(() => new HttpErrorResponse({ status: 401 }));
    }
    if (url === '/api/auth/csrf') {
      return of({ token: 'csrf-tok' });
    }
    if (url === '/api/communities') {
      return backend.list();
    }
    if (url.startsWith('/api/communities/') && url.endsWith('/owners')) {
      const rawId = url.slice('/api/communities/'.length, -'/owners'.length);
      return backend.listOwners(decodeURIComponent(rawId), options?.params);
    }
    if (url.startsWith('/api/communities/')) {
      return backend.detail(decodeURIComponent(url.replace('/api/communities/', '')));
    }
    return throwError(() => new HttpErrorResponse({ status: 404 }));
  });

  const post = vi.fn((url: string, body: unknown) => {
    if (url === '/api/communities') {
      return backend.create(body);
    }
    if (url.startsWith('/api/communities/') && url.endsWith('/owners')) {
      const rawId = url.slice('/api/communities/'.length, -'/owners'.length);
      return backend.addOwners(decodeURIComponent(rawId), body);
    }
    if (url === '/api/auth/logout') {
      signedIn = false;
      return of({});
    }
    return throwError(() => new HttpErrorResponse({ status: 404 }));
  });

  const patch = vi.fn((url: string, body: unknown) => {
    if (url.startsWith('/api/communities/')) {
      return backend.rename(decodeURIComponent(url.replace('/api/communities/', '')), body);
    }
    return throwError(() => new HttpErrorResponse({ status: 404 }));
  });

  const put = mockMaintenanceWrites(backend);

  TestBed.configureTestingModule({
    providers: [...appConfig.providers, { provide: HttpClient, useValue: { get, post, patch, put } }],
  });

  const router = TestBed.inject(Router);
  const harness = await RouterTestingHarness.create();
  return { harness, router, backend, get, post, patch, put };
}

export function setField(root: ParentNode, selector: string, value: string, eventName = 'input'): void {
  const el = root.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector);
  if (!el) {
    throw new Error(`Element not found: ${selector}`);
  }
  el.value = value;
  el.dispatchEvent(new Event(eventName, { bubbles: true }));
}

export function fillValidCreateForm(root: HTMLElement): void {
  setField(root, '#create-community-name', 'Sri Sai Avenue');
  setField(root, '#create-community-address', 'Plot 12, Madhapur\nHyderabad');
  setField(root, '#create-community-state', 'IN-TG', 'change');
  setField(root, '#create-community-pin', '500081');
  setField(root, '#create-community-phone', '98765 43210');
  setField(root, '#create-community-email', 'Office@SriSai.org');
}

export function fillOwnerRowInputs(
  root: ParentNode,
  rowIndex: number,
  values: { unitNumber: string; ownerName: string; mobile: string; email?: string },
): void {
  const rows = Array.from(root.querySelectorAll<HTMLTableRowElement>('tr.owner-row'));
  const row = rows[rowIndex];
  if (!row) {
    throw new Error(`Owner row not found at index ${rowIndex}`);
  }
  const inputs = Array.from(row.querySelectorAll<HTMLInputElement>('input'));
  const fields = [values.unitNumber, values.ownerName, values.mobile, values.email ?? ''];
  fields.forEach((value, idx) => {
    inputs[idx].value = value;
    inputs[idx].dispatchEvent(new Event('input', { bubbles: true }));
  });
}

export function findButton(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
    button => button.textContent?.includes(text) || button.getAttribute('aria-label')?.includes(text),
  );
}
