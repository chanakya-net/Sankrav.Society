import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject, throwError } from 'rxjs';
import { appConfig } from '../app.config';
import { Login } from './login';

const TAG_1 = '11111111111111111111111111111111';
const TAG_2 = '22222222222222222222222222222222';
const TAG_3 = '33333333333333333333333333333333';
const TAG_STALE = '99999999999999999999999999999999';

async function setup(status = 401) {
  const failure = (code: number) => throwError(() => new HttpErrorResponse({ status: code }));
  const session = vi.fn(() =>
    status === 200 ? of({ authenticated: true, sessionTag: TAG_1 }) : failure(status),
  );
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
  const waitForSignInReady = async () => {
    await vi.waitFor(() => {
      harness.detectChanges();
      const button = harness.routeNativeElement?.querySelector<HTMLButtonElement>('button.ib-btn--primary');
      expect(button).not.toBeNull();
      expect(button?.disabled).toBe(false);
    });
  };
  return { login, router, get, post, session, communities, harness, failure, click, waitForSignInReady };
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
    const { harness, post, failure, login, click, waitForSignInReady } = await setup();
    await harness.navigateByUrl('/app');
    await waitForSignInReady();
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
    expect(login.state()).toBe('authenticated');
    expect(login.logoutError()).toBe(true);
    expect(post).toHaveBeenCalledWith(
      '/api/auth/logout',
      {},
      { headers: { 'X-Session-Tag': TAG_1, 'X-CSRF': 'csrf' } },
    );
    session.mockReturnValue(failure(401));
    await click('button[aria-label="Account and appearance"]');
    document.querySelector<HTMLButtonElement>('.ib-profile-action-danger')?.click();
    await harness.fixture.whenStable();
    await vi.waitFor(() => expect(router.url).toBe('/sign-in'));
    expect(login.state()).toBe('anonymous');
    expect(login.logoutError()).toBe(false);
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
  const pending = new Subject<{ authenticated: boolean; sessionTag: string }>();
  session.mockReturnValue(pending.asObservable());
  const first = login.check();
  const second = login.check();
  expect(session).toHaveBeenCalledTimes(1);
  pending.next({ authenticated: true, sessionTag: TAG_1 });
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
  const { login, click, harness, waitForSignInReady } = await setup();
  const start = vi.spyOn(login, 'start').mockResolvedValue(true);
  await harness.navigateByUrl('/sign-in');
  await waitForSignInReady();
  await click();
  await click();
  expect(start).toHaveBeenCalledOnce();
  expect(harness.routeNativeElement?.querySelector('button.ib-btn--primary')?.getAttribute('aria-busy')).toBe('true');
});

it('tracks sessionTag across account replacement and responds to cross-tab BroadcastChannel and visibility events', async () => {
  const { login, session } = await setup();
  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_1 }));
  expect(await login.check()).toBe(true);
  expect(login.sessionTag()).toBe(TAG_1);
  const initialEpoch = login.sessionEpoch();

  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_2 }));
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(() => expect(login.sessionTag()).toBe(TAG_2));
  expect(login.sessionEpoch()).toBe(initialEpoch + 1);

  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_2 }));
  const pageShow = new Event('pageshow') as PageTransitionEvent;
  Object.defineProperty(pageShow, 'persisted', { value: true });
  window.dispatchEvent(pageShow);
  await vi.waitFor(() => expect(session).toHaveBeenCalledTimes(3));

  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  expect(login.sensitiveViewConcealed()).toBe(true);
  const nonPersisted = new Event('pageshow') as PageTransitionEvent;
  Object.defineProperty(nonPersisted, 'persisted', { value: false });
  window.dispatchEvent(nonPersisted);
  expect(session).toHaveBeenCalledTimes(3);

  if (typeof BroadcastChannel !== 'undefined') {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    const peer = new BroadcastChannel('sankrav-society-session');
    const ack = new BroadcastChannel('sankrav-society-session');
    const sendAndWait = (msg: unknown) =>
      new Promise<void>(resolve => {
        ack.onmessage = () => resolve();
        peer.postMessage(msg);
      });

    await sendAndWait(null);
    await sendAndWait({ kind: 'logout', tag: TAG_STALE });
    expect(login.state()).toBe('authenticated');
    expect(login.sessionTag()).toBe(TAG_2);

    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_2 }));
    await sendAndWait({ kind: 'replaced', tag: TAG_STALE });
    await vi.waitFor(() => expect(session).toHaveBeenCalledTimes(4));
    expect(login.state()).toBe('authenticated');
    expect(login.sessionTag()).toBe(TAG_2);

    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_3 }));
    await sendAndWait({ kind: 'replaced', tag: TAG_3 });
    await vi.waitFor(() => expect(login.sessionTag()).toBe(TAG_3));

    await sendAndWait({ kind: 'logout', tag: TAG_3 });
    await vi.waitFor(() => expect(login.state()).toBe('expired'));
    expect(login.sessionTag()).toBeNull();
    peer.close();
    ack.close();
  }
});

it('handles logout CSRF failure, lost logout response, stale-tag 401, and invalidated pending checks', async () => {
  const { login, get, post, session, router, failure } = await setup();
  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_1 }));
  await login.check();

  const pending200 = new Subject<{ authenticated: boolean; sessionTag: string }>();
  session.mockReturnValueOnce(pending200.asObservable());
  const staleCheck = login.check();
  await login.expireSession(false);
  expect(login.state()).toBe('expired');
  pending200.next({ authenticated: true, sessionTag: TAG_1 });
  pending200.complete();
  expect(await staleCheck).toBe(false);
  expect(login.state()).toBe('expired');
  expect(login.sessionTag()).toBeNull();

  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_2 }));
  await login.check();
  const pending401 = new Subject<{ authenticated: boolean; sessionTag: string }>();
  session.mockReturnValueOnce(pending401.asObservable());
  const staleErrCheck = login.check();
  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_2 }));
  const replacementCheck = login.revalidate();
  pending401.error(new HttpErrorResponse({ status: 401 }));
  expect(await staleErrCheck).toBe(false);
  await replacementCheck;
  expect(login.state()).toBe('authenticated');

  const baseGet = get.getMockImplementation();
  let failCsrf = true;
  get.mockImplementation((path: string) => {
    if (path.endsWith('csrf') && failCsrf) {
      return failure(503);
    }
    return baseGet ? baseGet(path) : failure(404);
  });
  session.mockReturnValueOnce(failure(503));
  expect(await login.logout()).toBe(false);
  expect(login.state()).toBe('authenticated');
  expect(login.logoutError()).toBe(true);
  expect(login.sensitiveViewConcealed()).toBe(true);
  failCsrf = false;

  post.mockReturnValueOnce(failure(503));
  session.mockReturnValueOnce(failure(401));
  expect(await login.logout()).toBe(true);
  expect(login.state()).toBe('anonymous');
  expect(login.logoutError()).toBe(false);

  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_STALE }));
  await login.check();
  post.mockReturnValueOnce(failure(401));
  expect(await login.logout()).toBe(true);
  expect(login.state()).toBe('expired');
  expect(router.url).toBe('/sign-in');
});

it('preserves authenticated state and flags revalidationDegraded on background 503 until recovered', async () => {
  const { login, session } = await setup();
  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_1 }));
  await login.check();
  expect(login.revalidationDegraded()).toBe(false);

  session.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));
  expect(await login.check()).toBe(false);
  expect(login.state()).toBe('authenticated');
  expect(login.revalidationDegraded()).toBe(true);
  expect(login.sessionTag()).toBe(TAG_1);

  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_1 }));
  expect(await login.check()).toBe(true);
  expect(login.revalidationDegraded()).toBe(false);
});

it('navigates out of /app when background revalidation sees 401 or replaced sessionTag', async () => {
  const { login, session, router, harness } = await setup();
  session.mockReturnValue(of({ authenticated: true, sessionTag: TAG_1 }));
  await login.check();
  await harness.navigateByUrl('/app/communities/new');

  session.mockReturnValue(of({ authenticated: true, sessionTag: TAG_2 }));
  await login.check();
  expect(login.sessionTag()).toBe(TAG_2);

  session.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 })));
  await login.check();
  expect(router.url).toBe('/sign-in');
});
