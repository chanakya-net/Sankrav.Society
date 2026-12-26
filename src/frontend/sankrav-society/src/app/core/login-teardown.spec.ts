import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { EMPTY, of, Subject, throwError, type Observable } from 'rxjs';
import { appConfig } from '../app.config';
import { LOGIN_TIMEOUTS, Login } from './login';
import { CHECK_CANCELLED, postSessionBroadcast, postWithCsrf, runWithAuthCookieLock } from './login.helpers';

const TAG_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const TAG_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

async function setupEnv(timeouts = { lockAcquireMs: 10_000, mutationMs: 15_000, sessionCheckMs: 15_000 }) {
  const csrf = vi.fn<() => Observable<{ token: string }>>(() => of({ token: 'csrf-tok' }));
  const session = vi.fn<() => Observable<unknown>>(() => of({ authenticated: true, sessionTag: TAG_A }));
  const post = vi.fn<(url: string) => Observable<object>>(() => of({}));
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
    providers: [
      ...appConfig.providers,
      { provide: HttpClient, useValue: { get, post } },
      { provide: LOGIN_TIMEOUTS, useValue: timeouts },
    ],
  });
  const login = TestBed.inject(Login);
  const router = TestBed.inject(Router);
  const harness = await RouterTestingHarness.create();
  return { login, router, harness, csrf, session, post };
}

afterEach(() => {
  vi.restoreAllMocks();
  TestBed.resetTestingModule();
  sessionStorage.clear();
});

it('broadcasts replacement immediately after 204 completion even when follow-up session GET fails or stalls (H1)', async () => {
  if (typeof BroadcastChannel === 'undefined') {
    return;
  }
  const { login, session, post } = await setupEnv();
  const observed: unknown[] = [];
  const peer = new BroadcastChannel('sankrav-society-session');
  peer.onmessage = (event: MessageEvent) => observed.push(event.data);

  // 1) Successful 204 (null) completion broadcasts tagless replacement WHILE follow-up GET is still pending
  sessionStorage.setItem('society.login.tab', 'proof-b');
  post.mockReturnValueOnce(of(null as unknown as object));
  const heldGet = new Subject<unknown>();
  session.mockReturnValueOnce(heldGet.asObservable());
  const pComplete = login.check(true);
  await vi.waitFor(() => expect(heldGet.observed).toBe(true));
  await vi.waitFor(() => expect(observed).toContainEqual({ kind: 'replaced', tag: null }));
  expect(heldGet.observed).toBe(true);
  heldGet.error(new HttpErrorResponse({ status: 503 }));
  expect(await pComplete).toBe(false);

  // 2) Uncertain dispatched completion POST (503) also signals tagless replacement
  observed.length = 0;
  sessionStorage.setItem('society.login.tab', 'proof-uncertain');
  post.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));
  expect(await login.check(true)).toBe(false);
  await vi.waitFor(() => expect(observed).toContainEqual({ kind: 'replaced', tag: null }));

  // 3) Receiving tagless replacement in visible window conceals immediately and stays concealed on own 503
  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_A }));
  await login.check();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  const peerCheck = new Subject<unknown>();
  session.mockReturnValueOnce(peerCheck.asObservable());
  peer.postMessage({ kind: 'replaced', tag: null });
  await vi.waitFor(() => expect(peerCheck.observed).toBe(true));
  expect(login.sensitiveViewConcealed()).toBe(true);
  peerCheck.error(new HttpErrorResponse({ status: 503 }));
  await vi.waitFor(() => expect(login.showReverifyRetry()).toBe(true));
  expect(login.sensitiveViewConcealed()).toBe(true);
  peer.close();
});

it('rejects null, empty 200, and 204 session responses into degraded mode with Retry instead of cancellation (H2)', async () => {
  const { login, session } = await setupEnv();
  await login.check();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });

  for (const emptyResponse of [of(null), of(undefined), EMPTY]) {
    session.mockReturnValueOnce(emptyResponse);
    expect(await login.revalidate()).toBe(false);
    expect(login.state()).toBe('authenticated');
    expect(login.sessionTag()).toBe(TAG_A);
    expect(login.sensitiveViewConcealed()).toBe(true);
    expect(login.showReverifyRetry()).toBe(true);
  }

  // Same after hide/show cycle: Retry recovers cleanly
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  session.mockReturnValueOnce(of(null));
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(() => expect(login.showReverifyRetry()).toBe(true));
  expect(login.sensitiveViewConcealed()).toBe(true);

  session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_B }));
  expect(await login.revalidate()).toBe(true);
  expect(login.sessionTag()).toBe(TAG_B);
  expect(login.sensitiveViewConcealed()).toBe(false);
});

it('allocates fresh generation and cancel notifier for post-completion GET across overlapping resume/expiry (M1)', async () => {
  const { login, post, session } = await setupEnv();
  await login.check();

  const completePost = new Subject<object>();
  const resumeGetA = new Subject<unknown>();
  const completeGetB = new Subject<unknown>();
  post.mockReturnValueOnce(completePost.asObservable());
  session
    .mockReturnValueOnce(resumeGetA.asObservable())
    .mockReturnValueOnce(completeGetB.asObservable());

  sessionStorage.setItem('society.login.tab', 'proof-m1');
  const pComplete = login.check(true);
  await vi.waitFor(() => expect(completePost.observed).toBe(true));

  // Intervening hide/show starts resumeGetA while completePost is held
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  expect(resumeGetA.observed).toBe(true);

  // Release completePost -> resumeGetA is immediately unsubscribed, fresh completeGetB starts
  completePost.next({});
  completePost.complete();
  await vi.waitFor(() => expect(completeGetB.observed).toBe(true));
  expect(resumeGetA.observed).toBe(false);

  completeGetB.next({ authenticated: true, sessionTag: TAG_B });
  completeGetB.complete();
  expect(await pComplete).toBe(true);
  expect(login.sessionTag()).toBe(TAG_B);

  // Subsequent expireSession during post-completion GET immediately unsubscribes it
  const completePost2 = new Subject<object>();
  const completeGet2 = new Subject<unknown>();
  post.mockReturnValueOnce(completePost2.asObservable());
  session.mockReturnValueOnce(completeGet2.asObservable());
  sessionStorage.setItem('society.login.tab', 'proof-m1-2');
  const pComplete2 = login.check(true);
  await vi.waitFor(() => expect(completePost2.observed).toBe(true));
  completePost2.next({});
  completePost2.complete();
  await vi.waitFor(() => expect(completeGet2.observed).toBe(true));

  await login.expireSession(false);
  expect(completeGet2.observed).toBe(false);
  expect(await pComplete2).toBe(false);
  expect(login.state()).toBe('expired');
});

it('halts all further HTTP, state, and navigation work when Login is destroyed mid-flight (M2)', async () => {
  // 1) Destroy during logout POST -> no recovery GET started
  const env1 = await setupEnv();
  await env1.login.check();
  const heldPost = new Subject<object>();
  env1.post.mockReturnValueOnce(heldPost.asObservable());
  const sessionCallsBefore = env1.session.mock.calls.length;
  const navSpy1 = vi.spyOn(env1.router, 'navigateByUrl');
  const pLogout = env1.login.logout();
  await vi.waitFor(() => expect(heldPost.observed).toBe(true));

  TestBed.resetTestingModule();
  expect(heldPost.observed).toBe(false);
  expect(await pLogout).toBe(false);
  expect(env1.session).toHaveBeenCalledTimes(sessionCallsBefore);
  expect(navSpy1).not.toHaveBeenCalled();

  // 2a) Destroy in no-lock fallback before CSRF emits -> POST is never sent
  const originalLocks = (navigator as Navigator & { locks?: unknown }).locks;
  Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
  try {
    const env2 = await setupEnv();
    await env2.login.check();
    const heldCsrf = new Subject<{ token: string }>();
    env2.csrf.mockReturnValueOnce(heldCsrf.asObservable());
    const pLogout2 = env2.login.logout();
    await vi.waitFor(() => expect(heldCsrf.observed).toBe(true));
    TestBed.resetTestingModule();
    heldCsrf.next({ token: 'late-csrf' });
    heldCsrf.complete();
    expect(await pLogout2).toBe(false);
    expect(env2.post).not.toHaveBeenCalled();

    // 2b) Destroy synchronously right after CSRF emits, before awaited continuation -> POST is never sent
    const env2b = await setupEnv();
    await env2b.login.check();
    const heldCsrfAfter = new Subject<{ token: string }>();
    env2b.csrf.mockReturnValueOnce(heldCsrfAfter.asObservable());
    const pLogout2b = env2b.login.logout();
    await vi.waitFor(() => expect(heldCsrfAfter.observed).toBe(true));
    heldCsrfAfter.next({ token: 'emitted-before-destroy' });
    heldCsrfAfter.complete();
    TestBed.resetTestingModule();
    expect(await pLogout2b).toBe(false);
    expect(env2b.post).not.toHaveBeenCalled();

    // 3) Destroy during session verification GET -> unsubscribes and calls after destroy are no-ops
    const env3 = await setupEnv();
    await env3.login.check();
    const heldVerify = new Subject<unknown>();
    env3.session.mockReturnValueOnce(heldVerify.asObservable());
    const pVerify = env3.login.revalidate();
    expect(heldVerify.observed).toBe(true);
    TestBed.resetTestingModule();
    expect(heldVerify.observed).toBe(false);
    expect(await pVerify).toBe(false);
    expect(await env3.login.start()).toBe(false);
    expect(await env3.login.check()).toBe(false);
    expect(await env3.login.logout()).toBe(false);
    await env3.login.expireSession();
  } finally {
    Object.defineProperty(navigator, 'locks', { value: originalLocks, configurable: true });
  }
});

it('aborts queued Web Lock request promptly when Login is destroyed before acquisition (M2)', async () => {
  const originalLocks = (navigator as Navigator & { locks?: unknown }).locks;
  let aborted = false;
  let callbackRan = false;
  Object.defineProperty(navigator, 'locks', {
    value: {
      request: (_name: string, opts: { signal?: AbortSignal }, cb: () => Promise<unknown>) =>
        new Promise((_resolve, reject) => {
          opts.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new DOMException('Aborted', 'AbortError'));
          });
          void cb;
        }),
    },
    configurable: true,
  });
  try {
    const env4 = await setupEnv();
    await env4.login.check();
    env4.post.mockImplementation(() => {
      callbackRan = true;
      return of({});
    });
    const pQueued = env4.login.logout();
    TestBed.resetTestingModule();
    expect(await pQueued).toBe(false);
    expect(aborted).toBe(true);
    expect(callbackRan).toBe(false);
  } finally {
    Object.defineProperty(navigator, 'locks', { value: originalLocks, configurable: true });
  }

  // Direct helper edge checks: already-destroyed lock/CSRF skip and closed BroadcastChannel swallow
  const noop$ = new Subject<void>();
  expect(await runWithAuthCookieLock(async () => 'ok', 50, noop$, () => true)).toBeUndefined();
  const fakeHttp = { get: vi.fn(), post: vi.fn() } as unknown as HttpClient;
  expect(
    await postWithCsrf(fakeHttp, '/api/auth/logout', {}, {
      timeoutMs: 50,
      destroyed$: noop$,
      isAllowed: () => false,
    }),
  ).toBe(CHECK_CANCELLED);
  expect(() =>
    postSessionBroadcast(
      { postMessage: () => { throw new Error('closed'); } } as unknown as BroadcastChannel,
      { kind: 'logout', tag: null },
    ),
  ).not.toThrow();

  // Destroy during start() and during completeIdentityProof() returns false without dispatching state
  const env5 = await setupEnv();
  const heldStartPost = new Subject<object>();
  env5.post.mockReturnValueOnce(heldStartPost.asObservable());
  const pStart = env5.login.start();
  await vi.waitFor(() => expect(heldStartPost.observed).toBe(true));
  TestBed.resetTestingModule();
  expect(await pStart).toBe(false);

  const env6 = await setupEnv();
  const heldCompletePost = new Subject<object>();
  env6.post.mockReturnValueOnce(heldCompletePost.asObservable());
  sessionStorage.setItem('society.login.tab', 'proof-destroy');
  const pComplete = env6.login.check(true);
  await vi.waitFor(() => expect(heldCompletePost.observed).toBe(true));
  TestBed.resetTestingModule();
  expect(await pComplete).toBe(false);
});
