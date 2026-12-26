import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject, throwError } from 'rxjs';
import { appConfig } from '../app.config';
import { Login } from './login';

const TAG_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const TAG_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

async function setupRaceEnv() {
  const failure = (status: number) => throwError(() => new HttpErrorResponse({ status }));
  const csrf = vi.fn(() => of({ token: 'csrf-tok' }));
  const session = vi.fn(() => of({ authenticated: true, sessionTag: TAG_A } as Record<string, unknown>));
  const post = vi.fn(() => of({}));
  const get = vi.fn((path: string) => {
    if (path.endsWith('csrf')) {
      return csrf();
    }
    if (path.startsWith('/api/communities')) {
      return of([]);
    }
    return session();
  });
  TestBed.configureTestingModule({
    providers: [...appConfig.providers, { provide: HttpClient, useValue: { get, post } }],
  });
  const login = TestBed.inject(Login);
  const router = TestBed.inject(Router);
  const harness = await RouterTestingHarness.create();
  return { login, router, harness, csrf, session, post, failure };
}

afterEach(() => {
  vi.restoreAllMocks();
  TestBed.resetTestingModule();
  sessionStorage.clear();
});

it('invalidates prior resume check on second hide/show cycle across both completion orders (H1)', async () => {
  const originalBroadcast = globalThis.BroadcastChannel;
  Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  try {
    const { login, session } = await setupRaceEnv();
    await login.check();
    expect(login.sessionTag()).toBe(TAG_A);

    const check1 = new Subject<{ authenticated: boolean; sessionTag: string }>();
    const check2 = new Subject<{ authenticated: boolean; sessionTag: string }>();
    session.mockReturnValueOnce(check1.asObservable()).mockReturnValueOnce(check2.asObservable());

    // First hide -> show starts check1
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(login.sensitiveViewConcealed()).toBe(true);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(session).toHaveBeenCalledTimes(2);

    // Second hide -> show invalidates check1 and starts check2
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(login.sensitiveViewConcealed()).toBe(true);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(session).toHaveBeenCalledTimes(3);

    // Order 1: delayed A response from check1 resolves BEFORE B -> ignored, remains concealed
    check1.next({ authenticated: true, sessionTag: TAG_A });
    check1.complete();
    await Promise.resolve();
    expect(login.sensitiveViewConcealed()).toBe(true);

    // Check2 resolves with B -> replaces session cleanly and bumps epoch
    const epochBefore = login.sessionEpoch();
    check2.next({ authenticated: true, sessionTag: TAG_B });
    check2.complete();
    await vi.waitFor(() => expect(login.sessionTag()).toBe(TAG_B));
    expect(login.sessionEpoch()).toBe(epochBefore + 1);
    expect(login.sensitiveViewConcealed()).toBe(false);

    // Order 2: check3 starts, pagehide + show starts check4, check4 completes first, delayed check3 401 ignored
    const check3 = new Subject<{ authenticated: boolean; sessionTag: string }>();
    const check4 = new Subject<{ authenticated: boolean; sessionTag: string }>();
    session.mockReturnValueOnce(check3.asObservable()).mockReturnValueOnce(check4.asObservable());
    window.dispatchEvent(new Event('pagehide'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    document.dispatchEvent(new Event('visibilitychange'));

    check4.next({ authenticated: true, sessionTag: TAG_B });
    check4.complete();
    await vi.waitFor(() => expect(login.sensitiveViewConcealed()).toBe(false));

    check3.error(new HttpErrorResponse({ status: 401 }));
    await Promise.resolve();
    expect(login.state()).toBe('authenticated');
    expect(login.sessionTag()).toBe(TAG_B);
  } finally {
    globalThis.BroadcastChannel = originalBroadcast;
  }
});

it('keeps sensitive views concealed while logout holds CSRF, holds POST, and enters failure recovery (H2)', async () => {
  const { login, csrf, post, session } = await setupRaceEnv();
  await login.check();

  const pendingResume = new Subject<{ authenticated: boolean; sessionTag: string }>();
  const pendingCsrf = new Subject<{ token: string }>();
  const pendingPost = new Subject<object>();
  const pendingRecovery = new Subject<{ authenticated: boolean; sessionTag: string }>();
  session.mockReturnValueOnce(pendingResume.asObservable()).mockReturnValueOnce(pendingRecovery.asObservable());
  csrf.mockReturnValueOnce(pendingCsrf.asObservable());
  post.mockReturnValueOnce(pendingPost.asObservable());

  const resumePromise = login.revalidate();
  expect(login.sensitiveViewConcealed()).toBe(true);

  const logoutPromise = login.logout();
  expect(login.sensitiveViewConcealed()).toBe(true);
  expect(login.showReverifyRetry()).toBe(false);

  pendingCsrf.next({ token: 'csrf-tok' });
  pendingCsrf.complete();
  await vi.waitFor(() => expect(pendingPost.observed).toBe(true));
  expect(login.sensitiveViewConcealed()).toBe(true);

  pendingPost.error(new HttpErrorResponse({ status: 503 }));
  await vi.waitFor(() => expect(pendingRecovery.observed).toBe(true));
  expect(login.sensitiveViewConcealed()).toBe(true);

  pendingResume.next({ authenticated: true, sessionTag: TAG_A });
  pendingResume.complete();
  expect(await resumePromise).toBe(false);
  expect(login.sensitiveViewConcealed()).toBe(true);

  pendingRecovery.next({ authenticated: true, sessionTag: TAG_A });
  pendingRecovery.complete();
  expect(await logoutPromise).toBe(false);
  expect(login.sensitiveViewConcealed()).toBe(false);
  expect(login.logoutError()).toBe(true);
});

it('ignores delayed logout 401, 204, and 503 after replacement session B takes over and uses Web Locks (M1)', async () => {
  const lockCalls: string[] = [];
  const originalLocks = (navigator as Navigator & { locks?: unknown }).locks;
  Object.defineProperty(navigator, 'locks', {
    value: {
      request: async <T>(name: string, _opts: { signal?: AbortSignal }, fn: () => Promise<T>): Promise<T> => {
        lockCalls.push(name);
        return fn();
      },
    },
    configurable: true,
  });

  try {
    const { login, csrf, post, session, router, harness } = await setupRaceEnv();
    await login.check();
    await harness.navigateByUrl('/app/communities');

    // Case 1: Delayed 401 on logout POST after B replaced A leaves B untouched
    const post401 = new Subject<object>();
    post.mockReturnValueOnce(post401.asObservable());
    const staleLogout1 = login.logout();
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));

    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_B }));
    await login.revalidate();
    expect(login.sessionTag()).toBe(TAG_B);
    expect(login.sensitiveViewConcealed()).toBe(false);

    post401.error(new HttpErrorResponse({ status: 401 }));
    expect(await staleLogout1).toBe(false);
    expect(login.state()).toBe('authenticated');
    expect(login.sessionTag()).toBe(TAG_B);
    expect(router.url).not.toBe('/sign-in');

    // Case 2: Delayed 204 after replacement leaves newer session intact
    const post204 = new Subject<object>();
    post.mockReturnValueOnce(post204.asObservable());
    const staleLogout2 = login.logout();
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));

    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_A }));
    await login.revalidate();
    post204.next({});
    post204.complete();
    expect(await staleLogout2).toBe(false);
    expect(login.state()).toBe('authenticated');
    expect(login.sessionTag()).toBe(TAG_A);

    // Case 3: Delayed CSRF + 503 after replacement skips POST and leaves newer session intact
    const delayedCsrf = new Subject<{ token: string }>();
    csrf.mockReturnValueOnce(delayedCsrf.asObservable());
    const staleLogout3 = login.logout();
    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_B }));
    await login.revalidate();
    delayedCsrf.error(new HttpErrorResponse({ status: 503 }));
    expect(await staleLogout3).toBe(false);
    expect(login.state()).toBe('authenticated');
    expect(login.sessionTag()).toBe(TAG_B);
    expect(login.logoutError()).toBe(false);
    expect(post).toHaveBeenCalledTimes(2);
    expect(lockCalls.every(name => name === 'sankrav-society-auth-cookie')).toBe(true);
    expect(lockCalls.length).toBeGreaterThanOrEqual(3);
  } finally {
    Object.defineProperty(navigator, 'locks', { value: originalLocks, configurable: true });
  }
});

it('rejects missing, blank, or malformed sessionTag and preserves prior tag for replacement detection (M2)', async () => {
  const { login, session } = await setupRaceEnv();
  await login.check();
  expect(login.sessionTag()).toBe(TAG_A);
  const epochA = login.sessionEpoch();

  const invalidPayloads = [
    { authenticated: true },
    { authenticated: true, sessionTag: '   ' },
    { authenticated: true, sessionTag: 'short-tag' },
  ];
  for (const invalid of invalidPayloads) {
    session.mockReturnValueOnce(of(invalid));
    expect(await login.revalidate()).toBe(false);
    expect(login.state()).toBe('authenticated');
    expect(login.sessionTag()).toBe(TAG_A);
    expect(login.sensitiveViewConcealed()).toBe(true);
    expect(login.revalidationDegraded()).toBe(true);
  }

  // Subsequent valid B response detects replacement against preserved TAG_A and bumps sessionEpoch
  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_B }));
  expect(await login.revalidate()).toBe(true);
  expect(login.sessionTag()).toBe(TAG_B);
  expect(login.sessionEpoch()).toBe(epochA + 1);
  expect(login.sensitiveViewConcealed()).toBe(false);
});

it('coalesces duplicate resume checks, skips superseded logout POST, and handles tagless logout broadcast', async () => {
  const { login, csrf, post, session } = await setupRaceEnv();
  await login.check();

  // Coalesce duplicate visible + persisted pageshow within the same resume cycle
  const pendingResume = new Subject<{ authenticated: boolean; sessionTag: string }>();
  session.mockReturnValueOnce(pendingResume.asObservable());
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  const pageShow = new Event('pageshow') as PageTransitionEvent;
  Object.defineProperty(pageShow, 'persisted', { value: true });
  window.dispatchEvent(pageShow);
  expect(session).toHaveBeenCalledTimes(2);
  pendingResume.next({ authenticated: true, sessionTag: TAG_A });
  pendingResume.complete();
  await vi.waitFor(() => expect(login.sensitiveViewConcealed()).toBe(false));

  // Superseded after CSRF succeeds skips POST without touching replacement session
  const delayedCsrf = new Subject<{ token: string }>();
  csrf.mockReturnValueOnce(delayedCsrf.asObservable());
  const superseded = login.logout();
  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_B }));
  await login.revalidate();
  delayedCsrf.next({ token: 'csrf-tok' });
  delayedCsrf.complete();
  expect(await superseded).toBe(false);
  expect(post).not.toHaveBeenCalled();
  expect(login.sessionTag()).toBe(TAG_B);

  // Tagless logout broadcast revalidates authenticated tab
  if (typeof BroadcastChannel !== 'undefined') {
    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_B }));
    const peer = new BroadcastChannel('sankrav-society-session');
    peer.postMessage({ kind: 'logout', tag: null });
    await vi.waitFor(() => expect(session).toHaveBeenCalledTimes(4));
    peer.close();
  }
});
