import type { AntiforgeryToken, IdentityStart, SocietySession } from '@sankrav.society/api';
import type { HttpClient } from '@angular/common/http';
import { InjectionToken } from '@angular/core';
import { defaultIfEmpty, firstValueFrom, Subject, takeUntil, tap, timeout, type Observable } from 'rxjs';
import { parseSessionTag, type SessionBroadcastMessage } from './login-sync.helpers';

export { parseSessionTag };

export interface LoginTimeouts {
  readonly lockAcquireMs: number;
  readonly mutationMs: number;
  readonly sessionCheckMs: number;
}

export const LOGIN_TIMEOUTS = new InjectionToken<LoginTimeouts>('LOGIN_TIMEOUTS', {
  providedIn: 'root',
  factory: () => ({ lockAcquireMs: 10_000, mutationMs: 15_000, sessionCheckMs: 15_000 }),
});

export const TAB_PROOF_KEY = 'society.login.tab';
export const SESSION_CHANNEL_NAME = 'sankrav-society-session';
export const AUTH_COOKIE_LOCK = 'sankrav-society-auth-cookie';

export interface PendingCheckState {
  readonly run: Promise<boolean>;
  readonly concealing: boolean;
  readonly cycle: number | null;
  readonly visible: boolean;
}

export function canReusePendingSessionCheck(
  pending: PendingCheckState | null,
  shouldConceal: boolean,
  cycle: number | null,
  isVisible: boolean,
): boolean {
  if (!pending) {
    return false;
  }
  if (!shouldConceal) {
    return true;
  }
  return pending.concealing && (!isVisible || pending.visible) && (cycle === null || pending.cycle === cycle);
}

interface NavigatorLocksLike {
  request<R>(
    name: string,
    options: { signal?: AbortSignal },
    callback: () => Promise<R>,
  ): Promise<R>;
}

export const encodeBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

export async function runWithAuthCookieLock<T>(
  operation: () => Promise<T>,
  lockAcquireMs: number,
  destroyed$: Observable<void>,
  isDestroyed: () => boolean,
): Promise<T | undefined> {
  if (isDestroyed()) {
    return undefined;
  }
  const locks = (navigator as Navigator & { locks?: NavigatorLocksLike }).locks;
  if (!locks || typeof locks.request !== 'function') {
    return operation();
  }
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), lockAcquireMs);
  const onDestroy = destroyed$.subscribe(() => controller.abort());
  try {
    return await locks.request(AUTH_COOKIE_LOCK, { signal: controller.signal }, () => {
      clearTimeout(timerId);
      if (isDestroyed()) {
        return Promise.resolve(undefined);
      }
      return operation();
    });
  } finally {
    clearTimeout(timerId);
    onDestroy.unsubscribe();
  }
}

export function attachCrossTabChannel(
  onMessage: (payload: SessionBroadcastMessage | null | undefined) => void,
  onDestroy: (fn: () => void) => void,
): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') {
    return null;
  }
  try {
    const channel = new BroadcastChannel(SESSION_CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<SessionBroadcastMessage>) => onMessage(event.data);
    onDestroy(() => channel.close());
    return channel;
  } catch {
    return null;
  }
}

export async function createIdentityStartPayload(): Promise<IdentityStart> {
  const secret = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  sessionStorage.setItem(TAB_PROOF_KEY, secret);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return {
    tabDigest: encodeBase64Url(new Uint8Array(digest)),
    returnPage: '/app',
    requireMfa: true,
  };
}

export function clearTabProof(): void {
  try {
    sessionStorage.removeItem(TAB_PROOF_KEY);
  } catch {
    // Storage may be disabled by the browser. Server attempts expire independently.
  }
}

export function resolveSafeNavigationUrl(navigationUrl: string): string {
  const destination = new URL(navigationUrl, location.origin);
  if (destination.protocol !== 'https:' && destination.origin !== location.origin) {
    throw new Error();
  }
  return destination.href;
}

export const CHECK_CANCELLED = Symbol('session-check-cancelled');
const MAX_VERIFY_RESTARTS = 5;

export function isUnauthorizedError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && (error as { status?: unknown }).status === 401;
}

function extractVerifiedSessionTag(result: SocietySession | null | typeof CHECK_CANCELLED): string | null {
  if (result === CHECK_CANCELLED || !result || typeof result !== 'object' || result.authenticated !== true) {
    return null;
  }
  return parseSessionTag(result.sessionTag);
}

export async function resolveVerifiedSessionTag(
  http: HttpClient,
  options: {
    readonly timeoutMs: number;
    readonly isStale: () => boolean;
    readonly getVersion: () => number;
    readonly setCancel: (cancel: Subject<void> | null) => void;
    readonly shouldRetryForTag: (tag: string) => boolean;
    readonly shouldRetryForDenied: () => boolean;
  },
): Promise<string | typeof CHECK_CANCELLED> {
  for (let attempt = 0; attempt < MAX_VERIFY_RESTARTS; attempt += 1) {
    const version = options.getVersion();
    const cancel = new Subject<void>();
    options.setCancel(cancel);
    let cancelled = false;
    const stop$ = cancel.pipe(tap(() => {
      cancelled = true;
    }));
    let result: SocietySession | null | typeof CHECK_CANCELLED;
    try {
      result = await firstValueFrom(
        http
          .get<SocietySession | null>('/api/auth/session')
          .pipe(timeout(options.timeoutMs), takeUntil(stop$), defaultIfEmpty(CHECK_CANCELLED)),
      );
    } catch (error) {
      if (options.isStale()) {
        return CHECK_CANCELLED;
      }
      if (options.getVersion() !== version || (isUnauthorizedError(error) && options.shouldRetryForDenied())) {
        continue;
      }
      throw error;
    } finally {
      options.setCancel(null);
      cancel.complete();
    }
    if (options.isStale()) {
      return CHECK_CANCELLED;
    }
    if (options.getVersion() !== version) {
      continue;
    }
    if (cancelled) {
      return CHECK_CANCELLED;
    }
    const nextTag = extractVerifiedSessionTag(result);
    if (nextTag === null) {
      throw new Error('Invalid session payload.');
    }
    if (options.shouldRetryForTag(nextTag)) {
      continue;
    }
    return nextTag;
  }
  throw new Error('Session verification superseded repeatedly.');
}

export function isUncertainMutationError(error: unknown): boolean {
  const status = typeof error === 'object' && error !== null && 'status' in error ? (error as { status?: unknown }).status : undefined;
  return status !== 401 && status !== 403 && status !== 400;
}

export async function postWithCsrf<T>(
  http: HttpClient,
  path: string,
  body: object,
  options: {
    readonly extraHeaders?: Readonly<Record<string, string>>;
    readonly timeoutMs: number;
    readonly destroyed$: Observable<void>;
    readonly isAllowed: () => boolean;
    readonly onDispatched?: () => void;
  },
): Promise<T | typeof CHECK_CANCELLED> {
  if (!options.isAllowed()) {
    return CHECK_CANCELLED;
  }
  let aborted = false;
  const stop$ = options.destroyed$.pipe(tap(() => {
    aborted = true;
  }));
  const csrfResult = await firstValueFrom(
    http
      .get<AntiforgeryToken | null>('/api/auth/csrf')
      .pipe(timeout(options.timeoutMs), takeUntil(stop$), defaultIfEmpty(CHECK_CANCELLED)),
  );
  if (aborted || !options.isAllowed()) {
    return CHECK_CANCELLED;
  }
  if (
    csrfResult === CHECK_CANCELLED ||
    !csrfResult ||
    typeof csrfResult !== 'object' ||
    typeof csrfResult.token !== 'string' ||
    csrfResult.token.trim().length === 0
  ) {
    throw new Error('Invalid antiforgery token.');
  }
  options.onDispatched?.();
  const postResult = await firstValueFrom(
    http
      .post<T>(path, body, { headers: { ...options.extraHeaders, 'X-CSRF': csrfResult.token } })
      .pipe(timeout(options.timeoutMs), takeUntil(stop$), defaultIfEmpty(CHECK_CANCELLED)),
  );
  if (aborted || !options.isAllowed()) {
    return CHECK_CANCELLED;
  }
  if (postResult === CHECK_CANCELLED) {
    throw new Error('Empty mutation response.');
  }
  return postResult;
}

export async function runLockedAuthMutation(
  http: HttpClient,
  path: string,
  body: object,
  options: {
    readonly extraHeaders?: Readonly<Record<string, string>>;
    readonly lockAcquireMs: number;
    readonly mutationMs: number;
    readonly destroyed$: Observable<void>;
    readonly isDestroyed: () => boolean;
    readonly isAllowed: () => boolean;
    readonly onUncertainError: () => void;
  },
): Promise<boolean> {
  let dispatched = false;
  try {
    const result = await runWithAuthCookieLock(
      () =>
        postWithCsrf(http, path, body, {
          extraHeaders: options.extraHeaders,
          timeoutMs: options.mutationMs,
          destroyed$: options.destroyed$,
          isAllowed: options.isAllowed,
          onDispatched: () => {
            dispatched = true;
          },
        }),
      options.lockAcquireMs,
      options.destroyed$,
      options.isDestroyed,
    );
    return result !== undefined && result !== CHECK_CANCELLED && !options.isDestroyed();
  } catch (error) {
    if (dispatched && !options.isDestroyed() && isUncertainMutationError(error)) {
      options.onUncertainError();
    }
    throw error;
  }
}

export function postSessionBroadcast(channel: BroadcastChannel | null, message: SessionBroadcastMessage): void {
  try {
    channel?.postMessage(message);
  } catch {
    // Ignore closed or restricted channel errors.
  }
}

export function attachVisibilityListeners(
  doc: Document,
  onHide: () => void,
  onShow: () => void,
  onDestroy: (fn: () => void) => void,
): void {
  const onVisibility = () => {
    if (doc.visibilityState === 'hidden') {
      onHide();
    } else if (doc.visibilityState === 'visible') {
      onShow();
    }
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      onShow();
    }
  };
  doc.addEventListener('visibilitychange', onVisibility);
  const view = doc.defaultView;
  view?.addEventListener('pagehide', onHide);
  view?.addEventListener('pageshow', onPageShow);
  onDestroy(() => {
    doc.removeEventListener('visibilitychange', onVisibility);
    view?.removeEventListener('pagehide', onHide);
    view?.removeEventListener('pageshow', onPageShow);
  });
}
