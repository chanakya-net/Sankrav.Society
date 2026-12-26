import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject, type Observable } from 'rxjs';
import { appConfig } from '../app.config';
import { LOGIN_TIMEOUTS, Login } from './login';

const TAG_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const TAG_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const TAG_C = 'cccccccccccccccccccccccccccccccc';
const TAG_D = 'dddddddddddddddddddddddddddddddd';
const TAG_STALE = '99999999999999999999999999999999';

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
  const session = vi.fn<() => Observable<unknown>>(() => of({ authenticated: true, sessionTag: TAG_A }));
  const get = vi.fn((path: string) => {
    if (path.endsWith('csrf')) {
      return of({ token: 'csrf-tok' });
    }
    if (path.startsWith('/api/communities')) {
      return of([]);
    }
    return session();
  });
  TestBed.configureTestingModule({
    providers: [
      ...appConfig.providers,
      { provide: HttpClient, useValue: { get, post: vi.fn(() => of(null)) } },
      { provide: LOGIN_TIMEOUTS, useValue: { lockAcquireMs: 10_000, mutationMs: 15_000, sessionCheckMs: 15_000 } },
    ],
  });
  const login = TestBed.inject(Login);
  const harness = await RouterTestingHarness.create();
  return { login, harness, session };
}

function setVisibility(state: 'hidden' | 'visible'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  vi.restoreAllMocks();
  MemoryBroadcastChannel.reset();
  TestBed.resetTestingModule();
  sessionStorage.clear();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

it('invalidates resumed GET when logout(B) arrives after hidden replacement deferral (R9 M1)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  try {
    for (const outcome of ['401', 'C'] as const) {
      TestBed.resetTestingModule();
      MemoryBroadcastChannel.reset();
      const env = await setupEnv();
      await env.login.check();
      const peer = new MemoryBroadcastChannel('sankrav-society-session');
      MemoryBroadcastChannel.posted.length = 0;

      setVisibility('hidden');
      peer.postMessage({ kind: 'replaced', tag: null });
      peer.postMessage({ kind: 'replaced', tag: TAG_B });

      const resumedGet = new Subject<unknown>();
      const freshGet = new Subject<unknown>();
      env.session.mockReturnValueOnce(resumedGet.asObservable()).mockReturnValueOnce(freshGet.asObservable());

      setVisibility('visible');
      expect(resumedGet.observed).toBe(true);
      peer.postMessage({ kind: 'logout', tag: TAG_B });
      expect(resumedGet.observed).toBe(false);
      await vi.waitFor(() => expect(freshGet.observed).toBe(true));

      if (outcome === '401') {
        freshGet.error(new HttpErrorResponse({ status: 401 }));
        await vi.waitFor(() => expect(env.login.state()).toBe('anonymous'));
        expect(env.login.sessionTag()).toBeNull();
      } else {
        freshGet.next({ authenticated: true, sessionTag: TAG_C });
        freshGet.complete();
        await vi.waitFor(() => expect(env.login.sessionTag()).toBe(TAG_C));
        expect(env.login.sensitiveViewConcealed()).toBe(false);
      }
      expect(
        MemoryBroadcastChannel.posted.filter(m => m.sender !== peer && (m.data as { tag?: string }).tag === TAG_B),
      ).toHaveLength(0);
      peer.close();
    }
  } finally {
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});

it('preserves incoming target across delayed logout(A) so logout(B) cancels the recheck (R9 M1)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  try {
    for (const outcome of ['401', 'C'] as const) {
      TestBed.resetTestingModule();
      MemoryBroadcastChannel.reset();
      const env = await setupEnv();
      await env.login.check();
      const peer = new MemoryBroadcastChannel('sankrav-society-session');
      MemoryBroadcastChannel.posted.length = 0;

      const get1 = new Subject<unknown>();
      const get2 = new Subject<unknown>();
      const get3 = new Subject<unknown>();
      env.session
        .mockReturnValueOnce(get1.asObservable())
        .mockReturnValueOnce(get2.asObservable())
        .mockReturnValueOnce(get3.asObservable());

      peer.postMessage({ kind: 'replaced', tag: null });
      peer.postMessage({ kind: 'replaced', tag: TAG_B });
      expect(get1.observed).toBe(true);

      // Delayed logout(A) triggers a recheck without forgetting that B is the incoming replacement target
      peer.postMessage({ kind: 'logout', tag: TAG_A });
      expect(get1.observed).toBe(false);
      await vi.waitFor(() => expect(get2.observed).toBe(true));

      // Subsequent logout(B) cancels get2 immediately and forces a fresh cookie read
      peer.postMessage({ kind: 'logout', tag: TAG_B });
      expect(get2.observed).toBe(false);
      await vi.waitFor(() => expect(get3.observed).toBe(true));

      if (outcome === '401') {
        get3.error(new HttpErrorResponse({ status: 401 }));
        await vi.waitFor(() => expect(env.login.state()).toBe('anonymous'));
        expect(env.login.sessionTag()).toBeNull();
      } else {
        get3.next({ authenticated: true, sessionTag: TAG_C });
        get3.complete();
        await vi.waitFor(() => expect(env.login.sessionTag()).toBe(TAG_C));
        // Unrelated stale logout on now-stable session C remains harmless
        const callsBefore = env.session.mock.calls.length;
        peer.postMessage({ kind: 'logout', tag: TAG_STALE });
        expect(env.session).toHaveBeenCalledTimes(callsBefore);
        expect(env.login.sessionTag()).toBe(TAG_C);
      }
      expect(
        MemoryBroadcastChannel.posted.filter(m => m.sender !== peer && (m.data as { tag?: string }).tag === TAG_B),
      ).toHaveLength(0);
      peer.close();
    }
  } finally {
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});

it('does not renew one-time 401 retry on duplicate B announcements in authenticated replacement or bootstrap (R9 L1)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  try {
    // 1) Authenticated replacement: disputed GET + 1 fresh GET = strictly 2 GETs despite duplicate B notices
    const env1 = await setupEnv();
    await env1.login.check();
    const peer1 = new MemoryBroadcastChannel('sankrav-society-session');
    const authGets = [new Subject<unknown>(), new Subject<unknown>(), new Subject<unknown>()];
    authGets.forEach(s => env1.session.mockReturnValueOnce(s.asObservable()));
    MemoryBroadcastChannel.posted.length = 0;

    peer1.postMessage({ kind: 'replaced', tag: null });
    peer1.postMessage({ kind: 'replaced', tag: TAG_B });
    authGets[0].error(new HttpErrorResponse({ status: 401 }));
    await vi.waitFor(() => expect(authGets[1].observed).toBe(true));
    expect(MemoryBroadcastChannel.posted.filter(m => m.sender !== peer1)).toHaveLength(0);

    // Duplicate B announcements must NOT grant another 401 retry
    peer1.postMessage({ kind: 'replaced', tag: TAG_B });
    peer1.postMessage({ kind: 'replaced', tag: TAG_B });
    expect(authGets[1].observed).toBe(true);
    authGets[1].error(new HttpErrorResponse({ status: 401 }));
    await vi.waitFor(() => expect(env1.login.state()).toBe('anonymous'));
    expect(authGets[2].observed).toBe(false);
    expect(env1.session).toHaveBeenCalledTimes(3); // 1 initial check + strictly 2 replacement GETs
    peer1.close();

    // 2) Bootstrap: initial GET cancelled by tagless notice -> disputed GET + 1 fresh GET, duplicate B ignored
    TestBed.resetTestingModule();
    MemoryBroadcastChannel.reset();
    const env2 = await setupEnv();
    const peer2 = new MemoryBroadcastChannel('sankrav-society-session');
    const bootGets = [new Subject<unknown>(), new Subject<unknown>(), new Subject<unknown>(), new Subject<unknown>()];
    bootGets.forEach(s => env2.session.mockReturnValueOnce(s.asObservable()));

    const pBoot = env2.login.check();
    peer2.postMessage({ kind: 'replaced', tag: null });
    await vi.waitFor(() => expect(bootGets[1].observed).toBe(true));
    peer2.postMessage({ kind: 'replaced', tag: TAG_B });
    bootGets[1].error(new HttpErrorResponse({ status: 401 }));
    await vi.waitFor(() => expect(bootGets[2].observed).toBe(true));

    peer2.postMessage({ kind: 'replaced', tag: TAG_B });
    bootGets[2].error(new HttpErrorResponse({ status: 401 }));
    expect(await pBoot).toBe(false);
    expect(env2.login.state()).toBe('anonymous');
    expect(bootGets[3].observed).toBe(false);
    expect(env2.session).toHaveBeenCalledTimes(3); // 1 cancelled initial + strictly 2 replacement GETs

    // 3) Distinct tag C resets allowance and starts a fresh verification cleanly
    env2.session.mockReset();
    env2.session.mockReturnValueOnce(of({ authenticated: true, sessionTag: TAG_A }));
    await env2.login.check();
    const g1 = new Subject<unknown>();
    const g2 = new Subject<unknown>();
    const g3 = new Subject<unknown>();
    env2.session.mockReturnValueOnce(g1.asObservable()).mockReturnValueOnce(g2.asObservable()).mockReturnValueOnce(g3.asObservable());
    peer2.postMessage({ kind: 'replaced', tag: null });
    peer2.postMessage({ kind: 'replaced', tag: TAG_B });
    g1.error(new HttpErrorResponse({ status: 401 }));
    await vi.waitFor(() => expect(g2.observed).toBe(true));
    peer2.postMessage({ kind: 'replaced', tag: TAG_C });
    expect(g2.observed).toBe(false);
    await vi.waitFor(() => expect(g3.observed).toBe(true));
    g3.next({ authenticated: true, sessionTag: TAG_C });
    g3.complete();
    await vi.waitFor(() => expect(env2.login.sessionTag()).toBe(TAG_C));
    peer2.close();
  } finally {
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});

it('cancels C-triggered GET on logout(B) after conflicting announcements from two peers (R10 M1)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  try {
    for (const outcome of ['401', 'D'] as const) {
      TestBed.resetTestingModule();
      MemoryBroadcastChannel.reset();
      const env = await setupEnv();
      await env.login.check();
      const sender1 = new MemoryBroadcastChannel('sankrav-society-session');
      const sender2 = new MemoryBroadcastChannel('sankrav-society-session');
      MemoryBroadcastChannel.posted.length = 0;

      const getB = new Subject<unknown>();
      const getC = new Subject<unknown>();
      const freshGet = new Subject<unknown>();
      env.session
        .mockReturnValueOnce(getB.asObservable())
        .mockReturnValueOnce(getC.asObservable())
        .mockReturnValueOnce(freshGet.asObservable());

      // Sender 1 announces B, then Sender 2 delivers a delayed announcement for C
      sender1.postMessage({ kind: 'replaced', tag: null });
      sender1.postMessage({ kind: 'replaced', tag: TAG_B });
      expect(getB.observed).toBe(true);

      sender2.postMessage({ kind: 'replaced', tag: TAG_C });
      expect(getB.observed).toBe(false);
      await vi.waitFor(() => expect(getC.observed).toBe(true));

      // Sender 1 logs out B while getC is held -> getC cancels immediately and late B emission is ignored
      sender1.postMessage({ kind: 'logout', tag: TAG_B });
      expect(getC.observed).toBe(false);
      getC.next({ authenticated: true, sessionTag: TAG_B });
      getC.complete();
      await vi.waitFor(() => expect(freshGet.observed).toBe(true));
      expect(env.login.sessionTag()).not.toBe(TAG_B);

      if (outcome === '401') {
        freshGet.error(new HttpErrorResponse({ status: 401 }));
        await vi.waitFor(() => expect(env.login.state()).toBe('anonymous'));
        expect(env.login.sessionTag()).toBeNull();
      } else {
        freshGet.next({ authenticated: true, sessionTag: TAG_D });
        freshGet.complete();
        await vi.waitFor(() => expect(env.login.sessionTag()).toBe(TAG_D));
        expect(env.login.sensitiveViewConcealed()).toBe(false);
        // Once settled, unrelated old logouts cause zero GETs
        const callsAfterSettle = env.session.mock.calls.length;
        sender2.postMessage({ kind: 'logout', tag: TAG_STALE });
        expect(env.session).toHaveBeenCalledTimes(callsAfterSettle);
      }

      expect(
        MemoryBroadcastChannel.posted.filter(
          m => m.sender !== sender1 && m.sender !== sender2 && (m.data as { tag?: string }).tag === TAG_B,
        ),
      ).toHaveLength(0);
      sender1.close();
      sender2.close();
    }
  } finally {
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});

it('normalizes missing or non-string broadcast tags safely into tagless revalidation (L2)', async () => {
  const OriginalChannel = globalThis.BroadcastChannel;
  vi.stubGlobal('BroadcastChannel', MemoryBroadcastChannel);
  try {
    const env = await setupEnv();
    await env.login.check();
    const peer = new MemoryBroadcastChannel('sankrav-society-session');

    // Missing or malformed logout tag fails safe into revalidation instead of being ignored
    const get1 = new Subject<unknown>();
    const get2 = new Subject<unknown>();
    const get3 = new Subject<unknown>();
    env.session
      .mockReturnValueOnce(get1.asObservable())
      .mockReturnValueOnce(get2.asObservable())
      .mockReturnValueOnce(get3.asObservable());

    peer.postMessage({ kind: 'logout' });
    expect(get1.observed).toBe(true);
    expect(env.login.sensitiveViewConcealed()).toBe(true);
    get1.next({ authenticated: true, sessionTag: TAG_A });
    get1.complete();
    await vi.waitFor(() => expect(env.login.sensitiveViewConcealed()).toBe(false));

    peer.postMessage({ kind: 'logout', tag: 'not-a-hex-tag' });
    expect(get2.observed).toBe(true);
    get2.next({ authenticated: true, sessionTag: TAG_A });
    get2.complete();
    await vi.waitFor(() => expect(env.login.sensitiveViewConcealed()).toBe(false));

    // Malformed replaced tag normalizes to tagless replacement so a subsequent valid tag coalesces cleanly
    peer.postMessage({ kind: 'replaced', tag: 12345 });
    expect(get3.observed).toBe(true);
    peer.postMessage({ kind: 'replaced', tag: TAG_B });
    expect(get3.observed).toBe(true);
    get3.next({ authenticated: true, sessionTag: TAG_B });
    get3.complete();
    await vi.waitFor(() => expect(env.login.sessionTag()).toBe(TAG_B));
    peer.close();
  } finally {
    vi.stubGlobal('BroadcastChannel', OriginalChannel);
  }
});
