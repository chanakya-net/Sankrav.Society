import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { EMPTY, of, Subject, type Observable } from 'rxjs';
import { appConfig } from '../app.config';
import { LOGIN_TIMEOUTS, Login } from './login';

const TAG_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const TAG_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const TAG_C = 'cccccccccccccccccccccccccccccccc';

class MemoryBroadcastChannel {
  static readonly channels = new Set<MemoryBroadcastChannel>();
  static readonly posted: Array<{ readonly sender: MemoryBroadcastChannel; readonly data: unknown }> = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  private closed = false;

  constructor(readonly name: string) {
    MemoryBroadcastChannel.channels.add(this);
  }

  postMessage(data: unknown): void {
    MemoryBroadcastChannel.posted.push({ sender: this, data });
    for (const ch of [...MemoryBroadcastChannel.channels]) {
      if (ch !== this && !ch.closed && ch.name === this.name) {
        ch.onmessage?.({ data } as MessageEvent);
      }
    }
  }

  close(): void {
    this.closed = true;
    MemoryBroadcastChannel.channels.delete(this);
  }

  static reset(): void {
    MemoryBroadcastChannel.channels.clear();
    MemoryBroadcastChannel.posted.length = 0;
  }
}

async function setupEnv() {
  const csrf = vi.fn<() => Observable<unknown>>(() => of({ token: 'csrf-tok' }));
  const session = vi.fn<() => Observable<unknown>>(() => of({ authenticated: true, sessionTag: TAG_A }));
  const post = vi.fn<(url: string) => Observable<unknown>>(() => of(null));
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
      { provide: LOGIN_TIMEOUTS, useValue: { lockAcquireMs: 10_000, mutationMs: 15_000, sessionCheckMs: 15_000 } },
    ],
  });
  const login = TestBed.inject(Login);
  const harness = await RouterTestingHarness.create();
  return { login, harness, csrf, session, post };
}

function createPeerWindow(parent: EnvironmentInjector, router: Router) {
  const subjects: Subject<unknown>[] = [];
  let getCount = 0;
  const http = {
    get: vi.fn((path: string) => {
      if (path.endsWith('csrf')) {
        return of({ token: 'tok' });
      }
      getCount += 1;
      if (getCount === 1) {
        return of({ authenticated: true, sessionTag: TAG_A });
      }
      const subject = new Subject<unknown>();
      subjects.push(subject);
      return subject.asObservable();
    }),
    post: vi.fn(() => of(null)),
  };
  const injector = createEnvironmentInjector(
    [
      Login,
      { provide: HttpClient, useValue: http },
      { provide: Router, useValue: router },
      { provide: LOGIN_TIMEOUTS, useValue: { lockAcquireMs: 10_000, mutationMs: 15_000, sessionCheckMs: 15_000 } },
    ],
    parent,
  );
  return { injector, login: injector.get(Login), subjects, getStarts: () => getCount - 1 };
}

afterEach(() => {
  vi.restoreAllMocks();
  MemoryBroadcastChannel.reset();
  TestBed.resetTestingModule();
  sessionStorage.clear();
});

it('restarts initial verification on replacement or logout during bootstrap (M1)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  try {
    // Replacement during initial bootstrap supersedes stale GET A and resolves original check() with TAG_B
    const env1 = await setupEnv();
    const peer = new MemoryBroadcastChannel('sankrav-society-session');
    const getA = new Subject<unknown>();
    const getB = new Subject<unknown>();
    env1.session.mockReturnValueOnce(getA.asObservable()).mockReturnValueOnce(getB.asObservable());

    const pBootstrap = env1.login.check();
    expect(getA.observed).toBe(true);
    peer.postMessage({ kind: 'replaced', tag: null });
    expect(getA.observed).toBe(false);
    await vi.waitFor(() => expect(getB.observed).toBe(true));

    // Verified TAG_B notice coalesces into getB rather than cancelling it again
    peer.postMessage({ kind: 'replaced', tag: TAG_B });
    expect(getB.observed).toBe(true);
    getB.next({ authenticated: true, sessionTag: TAG_B });
    getB.complete();
    expect(await pBootstrap).toBe(true);
    expect(env1.login.sessionTag()).toBe(TAG_B);
    expect(env1.login.state()).toBe('authenticated');

    // Logout during initial bootstrap denies navigation
    peer.close();
    TestBed.resetTestingModule();
    MemoryBroadcastChannel.reset();
    const env2 = await setupEnv();
    const peer2 = new MemoryBroadcastChannel('sankrav-society-session');
    const bootGet1 = new Subject<unknown>();
    const bootGet2 = new Subject<unknown>();
    env2.session.mockReturnValueOnce(bootGet1.asObservable()).mockReturnValueOnce(bootGet2.asObservable());

    const pDenied = env2.login.check();
    expect(bootGet1.observed).toBe(true);
    peer2.postMessage({ kind: 'logout', tag: TAG_A });
    expect(bootGet1.observed).toBe(false);
    await vi.waitFor(() => expect(bootGet2.observed).toBe(true));
    bootGet2.error(new HttpErrorResponse({ status: 401 }));
    expect(await pDenied).toBe(false);
    expect(env2.login.state()).toBe('anonymous');
    expect(env2.login.sessionTag()).toBeNull();
    peer2.close();
  } finally {
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});

it('restarts post-completion verification in place when another window switches accounts (M1)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  try {
    const env3 = await setupEnv();
    await env3.login.check();
    const peer3 = new MemoryBroadcastChannel('sankrav-society-session');
    const postCompleteGet1 = new Subject<unknown>();
    const postCompleteGet2 = new Subject<unknown>();
    const postCompleteGet3 = new Subject<unknown>();
    env3.session
      .mockReturnValueOnce(postCompleteGet1.asObservable())
      .mockReturnValueOnce(postCompleteGet2.asObservable())
      .mockReturnValueOnce(postCompleteGet3.asObservable());
    sessionStorage.setItem('society.login.tab', 'proof-b');
    const pComplete = env3.login.check(true);
    await vi.waitFor(() => expect(postCompleteGet1.observed).toBe(true));

    // Peer switches to C: tagless notice restarts GET, then verified TAG_C coalesces; stale TAG_B retries once for TAG_C
    peer3.postMessage({ kind: 'replaced', tag: null });
    expect(postCompleteGet1.observed).toBe(false);
    await vi.waitFor(() => expect(postCompleteGet2.observed).toBe(true));
    peer3.postMessage({ kind: 'replaced', tag: TAG_C });
    expect(postCompleteGet2.observed).toBe(true);
    postCompleteGet2.next({ authenticated: true, sessionTag: TAG_B });
    postCompleteGet2.complete();
    await vi.waitFor(() => expect(postCompleteGet3.observed).toBe(true));
    postCompleteGet3.next({ authenticated: true, sessionTag: TAG_C });
    postCompleteGet3.complete();

    expect(await pComplete).toBe(true);
    expect(env3.login.sessionTag()).toBe(TAG_C);
    peer3.close();
  } finally {
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});

it('keeps cross-window replacement verification strictly linear across 5 staggered peers (M2)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  const peers: Array<ReturnType<typeof createPeerWindow>> = [];
  try {
    TestBed.configureTestingModule({ providers: [...appConfig.providers] });
    const parent = TestBed.inject(EnvironmentInjector);
    const router = TestBed.inject(Router);
    const doc = TestBed.inject(DOCUMENT);
    Object.defineProperty(doc, 'visibilityState', { value: 'visible', configurable: true });
    for (let i = 0; i < 5; i += 1) {
      peers.push(createPeerWindow(parent, router));
    }

    await Promise.all(peers.map(p => p.login.check()));
    const originator = new MemoryBroadcastChannel('sankrav-society-session');
    MemoryBroadcastChannel.posted.length = 0;

    // Deliver tagless notice then verified TAG_B before any peer responds
    originator.postMessage({ kind: 'replaced', tag: null });
    originator.postMessage({ kind: 'replaced', tag: TAG_B });
    for (const p of peers) {
      expect(p.login.sensitiveViewConcealed()).toBe(true);
      expect(p.getStarts()).toBe(1);
    }

    // Settle peers in staggered order -> zero echoes, strictly 1 GET per peer (5 total, not 20)
    const initialVerifiedEpochs = peers.map(p => p.login.sessionVerifiedEpoch());
    const initialResetEpochs = peers.map(p => p.login.sessionEpoch());
    for (const p of peers) {
      const active = p.subjects.at(-1) as Subject<unknown>;
      active.next({ authenticated: true, sessionTag: TAG_B });
      active.complete();
      await Promise.resolve();
    }
    await vi.waitFor(() => {
      for (const p of peers) {
        expect(p.login.sessionTag()).toBe(TAG_B);
        expect(p.login.sensitiveViewConcealed()).toBe(false);
      }
    });
    expect(peers.reduce((sum, p) => sum + p.getStarts(), 0)).toBe(5);
    expect(MemoryBroadcastChannel.posted.filter(m => m.sender !== originator)).toHaveLength(0);
    // Replacement increments sessionEpoch only, never the same-session sessionVerifiedEpoch (L2)
    peers.forEach((p, idx) => {
      expect(p.login.sessionEpoch()).toBe(initialResetEpochs[idx] + 1);
      expect(p.login.sessionVerifiedEpoch()).toBe(initialVerifiedEpochs[idx]);
    });

    // Different replacement tag (TAG_C) and new tagless notice still trigger fresh verification
    originator.postMessage({ kind: 'replaced', tag: TAG_C });
    for (const p of peers) {
      expect(p.getStarts()).toBe(2);
      const active = p.subjects.at(-1) as Subject<unknown>;
      active.next({ authenticated: true, sessionTag: TAG_C });
      active.complete();
    }
    await vi.waitFor(() => expect(peers.every(p => p.login.sessionTag() === TAG_C)).toBe(true));

    originator.postMessage({ kind: 'replaced', tag: null });
    expect(peers[0].getStarts()).toBe(3);
    originator.close();
  } finally {
    for (const p of peers) {
      p.injector.destroy();
    }
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});

it('recovers from malformed CSRF payloads and empty streams while accepting normal 204 null responses (M3)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  try {
    const { login, csrf, post, session } = await setupEnv();
    await login.check();
    const peer = new MemoryBroadcastChannel('sankrav-society-session');
    const observed: unknown[] = [];
    peer.onmessage = (event: MessageEvent) => observed.push(event.data);

    // Malformed CSRF payloads -> zero POSTs, zero broadcasts, bounded recovery clears logoutPending
    for (const badCsrf of [of(null), of({ token: null }), of({ token: '   ' }), EMPTY]) {
      observed.length = 0;
      post.mockClear();
      csrf.mockReturnValueOnce(badCsrf);
      session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_A }));
      expect(await login.logout()).toBe(false);
      expect(post).not.toHaveBeenCalled();
      expect(observed).toHaveLength(0);
      expect(login.logoutError()).toBe(true);
      expect(login.sensitiveViewConcealed()).toBe(false);
    }

    // Malformed CSRF followed by unavailable recovery GET shows Retry instead of permanent masking
    csrf.mockReturnValueOnce(of({ token: null }));
    session.mockReturnValueOnce(of(null));
    expect(await login.logout()).toBe(false);
    expect(login.logoutError()).toBe(true);
    expect(login.sensitiveViewConcealed()).toBe(true);
    expect(login.showReverifyRetry()).toBe(true);

    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_A }));
    expect(await login.revalidate()).toBe(true);
    expect(login.sensitiveViewConcealed()).toBe(false);

    // Empty POST stream broadcasts uncertain logout and enters recovery
    observed.length = 0;
    post.mockReturnValueOnce(EMPTY);
    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_A }));
    expect(await login.logout()).toBe(false);
    expect(observed).toContainEqual({ kind: 'logout', tag: null });
    expect(login.logoutError()).toBe(true);
    expect(login.sensitiveViewConcealed()).toBe(false);

    // Normal HTTP 204 represented by emitted null succeeds for both logout and identity completion
    observed.length = 0;
    post.mockReturnValueOnce(of(null));
    expect(await login.logout()).toBe(true);
    expect(login.state()).toBe('anonymous');
    expect(observed).toContainEqual({ kind: 'logout', tag: TAG_A });

    sessionStorage.setItem('society.login.tab', 'proof-204');
    post.mockReturnValueOnce(of(null));
    session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_B }));
    expect(await login.check(true)).toBe(true);
    expect(login.sessionTag()).toBe(TAG_B);
    peer.close();
  } finally {
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});

it('cancels pending replacement GET when incoming account logs out (R8 M1)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  try {
    // 1) Pending B followed by logout(B) and fresh 401 -> cancels stale GET and signs out without installing B
    const env1 = await setupEnv();
    await env1.login.check();
    const peer = new MemoryBroadcastChannel('sankrav-society-session');
    const getB = new Subject<unknown>();
    const freshGet = new Subject<unknown>();
    env1.session.mockReturnValueOnce(getB.asObservable()).mockReturnValueOnce(freshGet.asObservable());

    peer.postMessage({ kind: 'replaced', tag: null });
    peer.postMessage({ kind: 'replaced', tag: TAG_B });
    expect(getB.observed).toBe(true);
    peer.postMessage({ kind: 'logout', tag: TAG_B });
    expect(getB.observed).toBe(false);
    await vi.waitFor(() => expect(freshGet.observed).toBe(true));

    freshGet.error(new HttpErrorResponse({ status: 401 }));
    await vi.waitFor(() => expect(env1.login.state()).toBe('anonymous'));
    expect(env1.login.sessionTag()).toBeNull();
    peer.close();

    // 2) Pending B (and unknown tagless replacement) followed by logout(B) and fresh C -> installs C cleanly
    TestBed.resetTestingModule();
    MemoryBroadcastChannel.reset();
    const env2 = await setupEnv();
    await env2.login.check();
    const peer2 = new MemoryBroadcastChannel('sankrav-society-session');
    const getPending1 = new Subject<unknown>();
    const getPending2 = new Subject<unknown>();
    env2.session.mockReturnValueOnce(getPending1.asObservable()).mockReturnValueOnce(getPending2.asObservable());

    peer2.postMessage({ kind: 'replaced', tag: null });
    expect(getPending1.observed).toBe(true);
    peer2.postMessage({ kind: 'logout', tag: TAG_B });
    expect(getPending1.observed).toBe(false);
    await vi.waitFor(() => expect(getPending2.observed).toBe(true));
    getPending2.next({ authenticated: true, sessionTag: TAG_C });
    getPending2.complete();
    await vi.waitFor(() => expect(env2.login.sessionTag()).toBe(TAG_C));
    peer2.close();
  } finally {
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});

it('retries once when a coalesced replacement notice receives an earlier 401 (R8 M2)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  try {
    // 1) Bootstrap: old 401 -> fresh B succeeds without denying bootstrap
    const env1 = await setupEnv();
    const peer1 = new MemoryBroadcastChannel('sankrav-society-session');
    const g1 = new Subject<unknown>();
    const g2 = new Subject<unknown>();
    const g3 = new Subject<unknown>();
    env1.session.mockReturnValueOnce(g1.asObservable()).mockReturnValueOnce(g2.asObservable()).mockReturnValueOnce(g3.asObservable());

    const pBoot = env1.login.check();
    peer1.postMessage({ kind: 'replaced', tag: null });
    await vi.waitFor(() => expect(g2.observed).toBe(true));
    peer1.postMessage({ kind: 'replaced', tag: TAG_B });
    g2.error(new HttpErrorResponse({ status: 401 }));
    await vi.waitFor(() => expect(g3.observed).toBe(true));
    g3.next({ authenticated: true, sessionTag: TAG_B });
    g3.complete();
    expect(await pBoot).toBe(true);
    expect(env1.login.sessionTag()).toBe(TAG_B);
    peer1.close();

    // 2) Authenticated replacement: old 401 -> fresh B (no logout broadcast); then old 401 -> fresh 401 denies cleanly
    TestBed.resetTestingModule();
    MemoryBroadcastChannel.reset();
    const env2 = await setupEnv();
    await env2.login.check();
    const peer2 = new MemoryBroadcastChannel('sankrav-society-session');
    const peerGets = [new Subject<unknown>(), new Subject<unknown>(), new Subject<unknown>(), new Subject<unknown>()];
    peerGets.forEach(s => env2.session.mockReturnValueOnce(s.asObservable()));
    MemoryBroadcastChannel.posted.length = 0;

    peer2.postMessage({ kind: 'replaced', tag: null });
    peer2.postMessage({ kind: 'replaced', tag: TAG_B });
    peerGets[0].error(new HttpErrorResponse({ status: 401 }));
    await vi.waitFor(() => expect(peerGets[1].observed).toBe(true));
    expect(env2.login.sensitiveViewConcealed()).toBe(true);
    expect(MemoryBroadcastChannel.posted.filter(m => m.sender !== peer2)).toHaveLength(0);
    peerGets[1].next({ authenticated: true, sessionTag: TAG_B });
    peerGets[1].complete();
    await vi.waitFor(() => expect(env2.login.sessionTag()).toBe(TAG_B));

    peer2.postMessage({ kind: 'replaced', tag: null });
    peer2.postMessage({ kind: 'replaced', tag: TAG_C });
    peerGets[2].error(new HttpErrorResponse({ status: 401 }));
    await vi.waitFor(() => expect(peerGets[3].observed).toBe(true));
    peerGets[3].error(new HttpErrorResponse({ status: 401 }));
    await vi.waitFor(() => expect(env2.login.state()).toBe('anonymous'));
    peer2.close();
  } finally {
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});

it('rejects disputed tag on final verification attempt and separates reset vs verified epochs (R8 L1, L2)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  try {
    // L1: 4 tagless restarts + coalesced TAG_B on 5th GET returning disputed TAG_A -> fails unavailable, 5 GETs max
    const env1 = await setupEnv();
    const peer = new MemoryBroadcastChannel('sankrav-society-session');
    const gets = Array.from({ length: 6 }, () => new Subject<unknown>());
    gets.forEach(s => env1.session.mockReturnValueOnce(s.asObservable()));

    const pCheck = env1.login.check();
    for (let i = 0; i < 4; i += 1) {
      await vi.waitFor(() => expect(gets[i].observed).toBe(true));
      peer.postMessage({ kind: 'replaced', tag: null });
    }
    await vi.waitFor(() => expect(gets[4].observed).toBe(true));
    peer.postMessage({ kind: 'replaced', tag: TAG_B });
    gets[4].next({ authenticated: true, sessionTag: TAG_A });
    gets[4].complete();

    expect(await pCheck).toBe(false);
    expect(env1.login.state()).toBe('unavailable');
    expect(env1.login.sessionTag()).toBeNull();
    expect(env1.session).toHaveBeenCalledTimes(5);
    expect(gets[5].observed).toBe(false);

    // L2: Ordinary same-tag retry increments sessionVerifiedEpoch only, leaving sessionEpoch unchanged
    env1.session.mockReset();
    env1.session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_A }));
    expect(await env1.login.check()).toBe(true);
    const resetBefore = env1.login.sessionEpoch();
    const verifiedBefore = env1.login.sessionVerifiedEpoch();
    env1.session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_A }));
    expect(await env1.login.revalidate()).toBe(true);
    expect(env1.login.sessionEpoch()).toBe(resetBefore);
    expect(env1.login.sessionVerifiedEpoch()).toBe(verifiedBefore + 1);
    peer.close();
  } finally {
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});
