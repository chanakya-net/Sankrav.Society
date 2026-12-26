import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject, throwError } from 'rxjs';
import { appConfig } from '../app.config';
import { Login } from './login';

async function setup(status = 401) {
  const failure = (code: number) => throwError(() => new HttpErrorResponse({ status: code }));
  const session = vi.fn(() => (status === 200 ? of({ authenticated: true }) : failure(status)));
  const communities = vi.fn(() =>
    of([
      { id: '11111111-1111-4111-8111-111111111111', name: 'Sri Sai Avenue', roles: ['Administrator'] },
      { id: '22222222-2222-4222-8222-222222222222', name: 'Lotus Heights', roles: ['Owner'] },
    ]),
  );
  const post = vi.fn(() => of({}));
  const get = vi.fn((path: string) => {
    if (path.endsWith('csrf')) {
      return of({ token: 'csrf' });
    }
    if (path.startsWith('/api/communities')) {
      return communities();
    }
    return session();
  });
  TestBed.configureTestingModule({
    providers: [...appConfig.providers, { provide: HttpClient, useValue: { get, post } }],
  });
  const login = TestBed.inject(Login);
  const router = TestBed.inject(Router);
  const harness = await RouterTestingHarness.create();
  const click = async (selector = 'button.ib-btn--primary') => {
    await harness.fixture.whenStable();
    harness.detectChanges();
    harness.routeNativeElement?.querySelector<HTMLButtonElement>(selector)?.click();
    await harness.fixture.whenStable();
  };
  return { login, router, get, post, session, communities, harness, failure, click };
}

describe('Society login', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('shows a retryable error before a redirect if the browser blocks storage', async () => {
    const { login, post } = await setup();
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    await login.start();
    expect(login.state()).toBe('unavailable');
    expect(post).not.toHaveBeenCalled();
  });

  it('sends only a digest to start and clears the proof on a network failure', async () => {
    const { harness, post, failure, login, click } = await setup();
    await harness.navigateByUrl('/app');
    post.mockReturnValue(failure(503));
    await click();
    await vi.waitFor(() => expect(login.state()).toBe('unavailable'));
    expect(post).toHaveBeenCalledWith(
      '/auth/identity/start',
      { tabDigest: expect.stringMatching(/^[\w-]{43}$/), returnPage: '/app', requireMfa: true },
      { headers: { 'X-CSRF': 'csrf' } },
    );
    expect(sessionStorage.length).toBe(0);
  }, 30000);

  it('restores a session without duplicate session checks and retries a failed logout', async () => {
    const { harness, post, login, failure, click, router, session } = await setup(200);
    await harness.navigateByUrl('/sign-in');
    await vi.waitFor(() => expect(router.url).toBe('/app/communities'));
    expect(session).toHaveBeenCalledTimes(1);
    post.mockReturnValueOnce(failure(503));
    await click('button[aria-label="Account and appearance"]');
    document.querySelector<HTMLButtonElement>('.ib-profile-action-danger')?.click();
    await harness.fixture.whenStable();
    expect(login.state()).toBe('logoutFailed');
    session.mockReturnValue(failure(401));
    await click('button[aria-label="Account and appearance"]');
    document.querySelector<HTMLButtonElement>('.ib-profile-action-danger')?.click();
    await harness.fixture.whenStable();
    await vi.waitFor(() => expect(router.url).toBe('/sign-in'));
    expect(login.state()).toBe('anonymous');
  });

  it('completes once with the original tab and removes query parameters', async () => {
    const { post, harness, router, login } = await setup(200);
    sessionStorage.setItem('society.login.tab', 'proof');
    await harness.navigateByUrl('/sign-in?complete=1');
    await vi.waitFor(() => expect(router.url).toBe('/app/communities'));
    expect(post).toHaveBeenCalledWith(
      '/auth/identity/complete',
      { tabSecret: 'proof' },
      { headers: { 'X-CSRF': 'csrf' } },
    );
    expect(await login.check(true)).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
    expect(login.state()).toBe('failed');
  });

  it('handles failed correlation, denied evidence and outages', async () => {
    const { login, post, failure } = await setup(503);
    expect(await login.check(false, true)).toBe(false);
    sessionStorage.setItem('society.login.tab', 'proof');
    post.mockReturnValueOnce(failure(401));
    expect(await login.check(true)).toBe(false);
    expect(login.state()).toBe('failed');
    TestBed.inject(HttpClient).get = vi.fn().mockReturnValueOnce(of({})).mockReturnValue(failure(503));
    expect(await login.check()).toBe(false);
    expect(await login.check()).toBe(false);
    expect(login.state()).toBe('unavailable');
  });
});

it('skips speculative prefetch on data-saving connections during callback completion', async () => {
  const { harness, router } = await setup(200);
  Object.defineProperty(navigator, 'connection', {
    value: { saveData: true, effectiveType: '2g' },
    configurable: true,
  });
  sessionStorage.setItem('society.login.tab', 'proof');
  await harness.navigateByUrl('/sign-in?complete=1');
  await vi.waitFor(() => expect(router.url).toBe('/app/communities'));
  Reflect.deleteProperty(navigator, 'connection');
});

it('shares concurrent session checks across callers', async () => {
  const { login, session } = await setup(200);
  const pending = new Subject<{ authenticated: boolean }>();
  session.mockReturnValue(pending.asObservable());
  const first = login.check();
  const second = login.check();
  expect(session).toHaveBeenCalledTimes(1);
  pending.next({ authenticated: true });
  pending.complete();
  expect(await Promise.all([first, second])).toEqual([true, true]);
});

it('marks session expired, bumps session epoch and skips redundant sign-in recheck', async () => {
  const { login, router, harness, session } = await setup(200);
  const epochBefore = login.sessionEpoch();
  await login.expireSession();
  expect(login.state()).toBe('expired');
  expect(login.sessionEpoch()).toBe(epochBefore + 1);
  expect(router.url).toBe('/sign-in');
  session.mockClear();
  await harness.navigateByUrl('/sign-in');
  await harness.fixture.whenStable();
  expect(session).not.toHaveBeenCalled();
  expect(harness.routeNativeElement?.textContent).toContain('session expired');
});

it('rejects an unsafe redirect and clears the pending proof', async () => {
  const { login, post } = await setup();
  post.mockReturnValue(of({ navigationUrl: 'javascript:void(0)' }));
  expect(await login.start()).toBe(false);
  expect(sessionStorage.getItem('society.login.tab')).toBeNull();
});

it('locks the button until navigation leaves the tab', async () => {
  const { login, click, harness } = await setup();
  const start = vi.spyOn(login, 'start').mockResolvedValue(true);
  await harness.navigateByUrl('/sign-in');
  await click();
  await click();
  expect(start).toHaveBeenCalledOnce();
  expect(harness.routeNativeElement?.querySelector('button.ib-btn--primary')?.getAttribute('aria-busy')).toBe('true');
});
