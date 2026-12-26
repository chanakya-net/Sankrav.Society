import type { CommunityDetail, CommunitySummary } from '@sankrav.society/api';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, throwError, type Observable } from 'rxjs';
import { appConfig } from '../../app.config';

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

export interface MockCommunitiesBackend {
  list: () => Observable<readonly CommunitySummary[]>;
  detail: (id: string) => Observable<CommunityDetail>;
  create: (body: unknown) => Observable<CommunityDetail>;
  rename: (id: string, body: unknown) => Observable<CommunityDetail>;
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
    create: vi.fn(() => of(DETAIL_A)),
    rename: vi.fn((_id: string, body: unknown) => {
      const payload = body as { name: string; version: number };
      return of({ ...DETAIL_A, name: payload.name, version: payload.version + 1 });
    }),
    ...overrides,
  };

  const get = vi.fn((url: string) => {
    if (url === '/api/auth/session') {
      return signedIn
        ? of({ authenticated: true })
        : throwError(() => new HttpErrorResponse({ status: 401 }));
    }
    if (url === '/api/auth/csrf') {
      return of({ token: 'csrf-tok' });
    }
    if (url === '/api/communities') {
      return backend.list();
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

  TestBed.configureTestingModule({
    providers: [...appConfig.providers, { provide: HttpClient, useValue: { get, post, patch } }],
  });

  const router = TestBed.inject(Router);
  const harness = await RouterTestingHarness.create();
  return { harness, router, backend, get, post, patch };
}

export function setField(root: HTMLElement, selector: string, value: string, eventName = 'input'): void {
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

export function findButton(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(button =>
    button.textContent?.includes(text),
  );
}

it('provides distinct default community fixtures', () => {
  expect(ID_A).not.toBe(ID_B);
  expect(DETAIL_A.canRename).toBe(true);
  expect(DETAIL_B.canRename).toBe(false);
});
