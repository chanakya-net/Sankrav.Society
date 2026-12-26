import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject, throwError, type Observable } from 'rxjs';
import { appConfig } from '../app.config';
import { LOGIN_TIMEOUTS, Login } from './login';
import { attachCrossTabChannel, clearTabProof, resolveSafeNavigationUrl } from './login.helpers';

const TAG_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const TAG_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

interface QueuedLockEntry {
  readonly run: () => void;
  readonly cancel: () => void;
}

function createQueuedLocksFake() {
  const buckets = new Map<string, { held: boolean; queue: QueuedLockEntry[] }>();
  const events: string[] = [];
  const getBucket = (name: string) => {
    let bucket = buckets.get(name);
    if (!bucket) {
      bucket = { held: false, queue: [] };
      buckets.set(name, bucket);
    }
    return bucket;
  };
  const next = (name: string) => {
    const bucket = getBucket(name);
    const entry = bucket.queue.shift();
    if (entry) {
      entry.run();
    } else {
      bucket.held = false;
    }
  };
  return {
    events,
    request: <T>(
      name: string,
      options: { signal?: AbortSignal },
      callback: () => Promise<T>,
    ): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        if (options.signal?.aborted) {
          events.push(`abort:${name}`);
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const bucket = getBucket(name);
        const run = () => {
          bucket.held = true;
          events.push(`acquire:${name}`);
          options.signal?.removeEventListener('abort', onAbort);
          Promise.resolve()
            .then(callback)
            .then(
              val => {
                events.push(`release:${name}`);
                next(name);
                resolve(val);
              },
              err => {
                events.push(`release:${name}`);
                next(name);
                reject(err);
              },
            );
        };
        const onAbort = () => {
          const idx = bucket.queue.findIndex(item => item.cancel === onAbort);
          if (idx >= 0) {
            bucket.queue.splice(idx, 1);
            events.push(`abort:${name}`);
            reject(new DOMException('Aborted', 'AbortError'));
          }
        };
        if (!bucket.held) {
          run();
        } else {
          events.push(`queue:${name}`);
          options.signal?.addEventListener('abort', onAbort, { once: true });
          bucket.queue.push({ run, cancel: onAbort });
        }
      }),
  };
}

async function setupEnv(timeouts = { lockAcquireMs: 10_000, mutationMs: 15_000, sessionCheckMs: 15_000 }) {
  const csrf = vi.fn(() => of({ token: 'csrf-tok' }));
  const session = vi.fn(() => of({ authenticated: true, sessionTag: TAG_A }));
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
  const harness = await RouterTestingHarness.create();
  return { login, harness, csrf, session, post };
}

afterEach(() => {
  vi.restoreAllMocks();
  TestBed.resetTestingModule();
  sessionStorage.clear();
});

it('invalidates pre-failure resume GET during logout recovery so stale 200 cannot unmask revoked draft (H1)', async () => {
  const { login, post, session } = await setupEnv();
  await login.check();

  const pendingLogout = new Subject<object>();
  const oldResumeGet = new Subject<{ authenticated: boolean; sessionTag: string }>();
  const freshRecoveryGet = new Subject<{ authenticated: boolean; sessionTag: string }>();
  post.mockReturnValueOnce(pendingLogout.asObservable());
  session
    .mockReturnValueOnce(oldResumeGet.asObservable())
    .mockReturnValueOnce(freshRecoveryGet.asObservable());

  const logoutDone = login.logout();
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));

  // Hide + show while logout POST is pending starts oldResumeGet
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  expect(oldResumeGet.observed).toBe(true);

  // Logout commits on server then loses response -> oldResumeGet is immediately unsubscribed and fresh GET runs
  pendingLogout.error(new HttpErrorResponse({ status: 503 }));
  await vi.waitFor(() => expect(freshRecoveryGet.observed).toBe(true));
  expect(oldResumeGet.observed).toBe(false);
  expect(login.sensitiveViewConcealed()).toBe(true);

  // Delivering stale 200 before fresh 401 is ignored
  oldResumeGet.next({ authenticated: true, sessionTag: TAG_A });
  oldResumeGet.complete();
  expect(login.sensitiveViewConcealed()).toBe(true);

  freshRecoveryGet.error(new HttpErrorResponse({ status: 401 }));
  expect(await logoutDone).toBe(true);
  expect(login.state()).toBe('anonymous');
  expect(login.sessionTag()).toBeNull();
});

it('treats visible transition as freshness boundary after hidden check or hidden broadcast (H2)', async () => {
  const { login, session } = await setupEnv();
  await login.check();

  const hiddenCheck = new Subject<{ authenticated: boolean; sessionTag: string }>();
  const visibleCheck = new Subject<{ authenticated: boolean; sessionTag: string }>();
  session
    .mockReturnValueOnce(hiddenCheck.asObservable())
    .mockReturnValueOnce(visibleCheck.asObservable());

  // Tab hidden: direct hidden check or deferred broadcast cannot satisfy next visible resume
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  const hiddenPromise = login.revalidate();
  expect(hiddenCheck.observed).toBe(true);

  // Even if hiddenCheck resolves with A while hidden, concealment stays true
  hiddenCheck.next({ authenticated: true, sessionTag: TAG_A });
  hiddenCheck.complete();
  await hiddenPromise;
  expect(login.sensitiveViewConcealed()).toBe(true);

  // Showing tab starts a fresh visible GET -> resolves B -> clears A's epoch
  const epochBefore = login.sessionEpoch();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  expect(visibleCheck.observed).toBe(true);
  visibleCheck.next({ authenticated: true, sessionTag: TAG_B });
  visibleCheck.complete();
  await vi.waitFor(() => expect(login.sessionTag()).toBe(TAG_B));
  expect(login.sessionEpoch()).toBe(epochBefore + 1);
  expect(login.sensitiveViewConcealed()).toBe(false);

  // Hidden replaced broadcast defers GET until tab becomes visible
  if (typeof BroadcastChannel !== 'undefined') {
    const peer = new BroadcastChannel('sankrav-society-session');
    const ack = new BroadcastChannel('sankrav-society-session');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const callsWhileHidden = session.mock.calls.length;
    await new Promise<void>(resolve => {
      ack.onmessage = () => resolve();
      peer.postMessage({ kind: 'replaced', tag: TAG_A });
    });
    expect(session).toHaveBeenCalledTimes(callsWhileHidden);

    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_A }));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(login.sessionTag()).toBe(TAG_A));
    peer.close();
    ack.close();
  }
});

it('unsubscribes superseded session GETs immediately across 12 rapid hide/show cycles (M1)', async () => {
  const { login, session } = await setupEnv();
  await login.check();

  const subjects: Subject<{ authenticated: boolean; sessionTag: string }>[] = [];
  session.mockImplementation(() => {
    const subj = new Subject<{ authenticated: boolean; sessionTag: string }>();
    subjects.push(subj);
    return subj.asObservable();
  });

  for (let i = 0; i < 12; i += 1) {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }

  expect(subjects).toHaveLength(12);
  for (let i = 0; i < 11; i += 1) {
    expect(subjects[i].observed).toBe(false);
  }
  expect(subjects[11].observed).toBe(true);
});

it('serializes logout and identity completion in both orders with lock-name isolation (M2, L2)', async () => {
  const originalLocks = (navigator as Navigator & { locks?: unknown }).locks;
  const locksFake = createQueuedLocksFake();
  Object.defineProperty(navigator, 'locks', { value: locksFake, configurable: true });
  try {
    const { login, post, session } = await setupEnv({ lockAcquireMs: 30, mutationMs: 200, sessionCheckMs: 200 });
    await login.check();

    const logoutPost = new Subject<object>();
    const completePost = new Subject<object>();
    post.mockImplementation((url: string) => {
      if (url === '/api/auth/logout') {
        return logoutPost.asObservable();
      }
      if (url === '/auth/identity/complete') {
        return completePost.asObservable();
      }
      return of({});
    });

    const pLogout = login.logout();
    await vi.waitFor(() => expect(logoutPost.observed).toBe(true));
    sessionStorage.setItem('society.login.tab', 'proof-1');
    const pComplete = login.check(true);
    await vi.waitFor(() => expect(locksFake.events).toContain('queue:sankrav-society-auth-cookie'));
    expect(completePost.observed).toBe(false);

    logoutPost.next({});
    logoutPost.complete();
    await vi.waitFor(() => expect(completePost.observed).toBe(true));
    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_B }));
    completePost.next({});
    completePost.complete();
    expect(await pLogout).toBe(true);
    expect(await pComplete).toBe(true);
    expect(login.sessionTag()).toBe(TAG_B);
    expect(login.state()).toBe('authenticated');

    // 1b) Reverse order: hold identity completion -> logout queues -> after release, logout runs and finishes cleanly
    locksFake.events.length = 0;
    const completePost2 = new Subject<object>();
    const logoutPost2 = new Subject<object>();
    post.mockImplementation((url: string) =>
      url === '/auth/identity/complete' ? completePost2.asObservable() : logoutPost2.asObservable(),
    );
    post.mockClear();
    sessionStorage.setItem('society.login.tab', 'proof-2');
    const pComplete2 = login.check(true);
    await vi.waitFor(() => expect(completePost2.observed).toBe(true));
    const pLogout2 = login.logout();
    await vi.waitFor(() => expect(locksFake.events).toContain('queue:sankrav-society-auth-cookie'));
    expect(logoutPost2.observed).toBe(false);

    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_A }));
    completePost2.next({});
    completePost2.complete();
    await vi.waitFor(() => expect(logoutPost2.observed).toBe(true));
    expect(locksFake.events).toEqual([
      'acquire:sankrav-society-auth-cookie',
      'queue:sankrav-society-auth-cookie',
      'release:sankrav-society-auth-cookie',
      'acquire:sankrav-society-auth-cookie',
    ]);
    logoutPost2.error(new HttpErrorResponse({ status: 401 }));
    expect(await pComplete2).toBe(true);
    expect(await pLogout2).toBe(false);
    expect(login.sessionTag()).toBe(TAG_A);
    expect(login.state()).toBe('authenticated');
  } finally {
    Object.defineProperty(navigator, 'locks', { value: originalLocks, configurable: true });
  }
});

it('ignores delayed POST 503 after replacement and bounds stalled locks and HTTP timeouts (M2, L2)', async () => {
  const originalLocks = (navigator as Navigator & { locks?: unknown }).locks;
  Object.defineProperty(navigator, 'locks', { value: createQueuedLocksFake(), configurable: true });
  try {
    const { login, post, session } = await setupEnv({ lockAcquireMs: 30, mutationMs: 200, sessionCheckMs: 200 });
    await login.check();

    // Delayed actual POST 503 after replacement leaves newer session intact
    const delayedPost503 = new Subject<object>();
    post.mockReturnValueOnce(delayedPost503.asObservable());
    const oldLogout = login.logout();
    await vi.waitFor(() => expect(delayedPost503.observed).toBe(true));
    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_B }));
    await login.revalidate();
    delayedPost503.error(new HttpErrorResponse({ status: 503 }));
    expect(await oldLogout).toBe(false);
    expect(login.sessionTag()).toBe(TAG_B);
    expect(login.logoutError()).toBe(false);

    // Bounded lock wait & HTTP timeout: stalled first logout aborts queued waiter, then releases for next caller
    const stalledPost = new Subject<object>();
    post.mockReturnValueOnce(stalledPost.asObservable()).mockReturnValueOnce(of({}));
    session.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
    const first = login.logout();
    await vi.waitFor(() => expect(stalledPost.observed).toBe(true));

    sessionStorage.setItem('society.login.tab', 'proof-aborted');
    const abortedWaiter = login.check(true);
    expect(await abortedWaiter).toBe(false);
    expect(post).not.toHaveBeenCalledWith('/auth/identity/complete', { tabSecret: 'proof-aborted' }, expect.anything());

    await first;
    expect(stalledPost.observed).toBe(false);
    expect(await login.logout()).toBe(true);

    // Stalled session check times out and marks revalidationDegraded cleanly
    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_A }));
    await login.check();
    const stalledSession = new Subject<{ authenticated: boolean; sessionTag: string }>();
    session.mockReturnValueOnce(stalledSession.asObservable());
    expect(await login.revalidate()).toBe(false);
    expect(stalledSession.observed).toBe(false);
    expect(login.revalidationDegraded()).toBe(true);

    // Helper edge branches: HTTPS redirect allowed, blocked storage swallowed, failing BroadcastChannel handled
    expect(resolveSafeNavigationUrl('https://identity.example.test/auth')).toBe('https://identity.example.test/auth');
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => clearTabProof()).not.toThrow();
    const origBc = globalThis.BroadcastChannel;
    globalThis.BroadcastChannel = class {
      constructor() {
        throw new Error('restricted');
      }
    } as unknown as typeof BroadcastChannel;
    expect(attachCrossTabChannel(() => undefined, () => undefined)).toBeNull();
    globalThis.BroadcastChannel = origBc;
  } finally {
    Object.defineProperty(navigator, 'locks', { value: originalLocks, configurable: true });
  }
});
