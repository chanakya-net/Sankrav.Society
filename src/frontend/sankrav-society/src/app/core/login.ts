import type { AntiforgeryToken, IdentityCompletion, IdentityNavigation } from '@sankrav.society/api';
import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Store, createAction, createReducer, on, props } from '@ngrx/store';
import { ReplaySubject, map, type Observable, type Subject } from 'rxjs';
import {
  CHECK_CANCELLED, LOGIN_TIMEOUTS, TAB_PROOF_KEY, attachCrossTabChannel, attachVisibilityListeners,
  canReusePendingSessionCheck, clearTabProof, createIdentityStartPayload, postSessionBroadcast,
  postWithCsrf, resolveSafeNavigationUrl, resolveVerifiedSessionTag, runLockedAuthMutation,
  type LoginTimeouts, type PendingCheckState,
} from './login.helpers';
import {
  INITIAL_SYNC_STATE, classifySessionBroadcast, clearPendingSync, consumeSyncExpectation,
  normalizeSessionBroadcast, reduceBootstrapBroadcast, reduceLogoutRevalidateBroadcast,
  reduceReplacedBroadcast, resumeSyncFromHidden, settleAuthenticatedSync,
  type CrossTabSyncState, type SessionBroadcastMessage,
} from './login-sync.helpers';

export { LOGIN_TIMEOUTS, type LoginTimeouts };

export type Session = 'anonymous' | 'authenticated' | 'failed' | 'unavailable' | 'expired';
const changed = createAction('[Session] Checked', props<{ state: Session }>());
export const sessionReducer = createReducer<Session>('anonymous', on(changed, (_, action) => action.state));

@Injectable({ providedIn: 'root' })
export class Login {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly store = inject(Store<{ session: Session }>);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly timeouts = inject(LOGIN_TIMEOUTS);
  private readonly destroyed$ = new ReplaySubject<void>(1);
  private destroyed = false;

  readonly state = this.store.selectSignal(s => s.session);
  private readonly sessionEpochSignal = signal(0);
  readonly sessionEpoch = this.sessionEpochSignal.asReadonly();
  private readonly sessionTagSignal = signal<string | null>(null);
  readonly sessionTag = this.sessionTagSignal.asReadonly();
  private readonly revalidatingSignal = signal(false);
  readonly revalidating = this.revalidatingSignal.asReadonly();
  private readonly revalidationDegradedSignal = signal(false);
  readonly revalidationDegraded = this.revalidationDegradedSignal.asReadonly();
  private readonly resumeVerificationRequiredSignal = signal(false);
  private readonly logoutPendingSignal = signal(false);
  private readonly logoutErrorSignal = signal(false);
  readonly logoutError = this.logoutErrorSignal.asReadonly();
  readonly sensitiveViewConcealed = computed(() =>
    this.revalidatingSignal() || this.revalidationDegradedSignal() ||
    this.resumeVerificationRequiredSignal() || this.logoutPendingSignal(),
  );
  readonly showReverifyRetry = computed(() =>
    this.revalidationDegradedSignal() && !this.revalidatingSignal() && !this.logoutPendingSignal(),
  );
  private readonly sessionVerifiedEpochSignal = signal(0);
  readonly sessionVerifiedEpoch = this.sessionVerifiedEpochSignal.asReadonly();

  private checkGeneration = 0;
  private visibilityCycle = 0;
  private sessionChangeVersion = 0;
  private verifyingSession = false;
  private verifyingComplete = false;
  private pending: PendingCheckState | null = null;
  private sync: CrossTabSyncState = INITIAL_SYNC_STATE;
  private checkCancel: Subject<void> | null = null;
  private verifiedNavigationPending = false;
  private bypassingLeaveGuard = false;
  private channel: BroadcastChannel | null = null;
  private readonly sessionResetHandlers = new Set<() => void>();

  constructor() {
    this.channel = attachCrossTabChannel(payload => this.handleBroadcastMessage(payload), fn => this.destroyRef.onDestroy(fn));
    this.setupVisibilityRevalidation();
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.invalidatePendingChecks();
      this.destroyed$.next();
      this.destroyed$.complete();
    });
  }

  registerSessionResetHandler(handler: () => void): () => void {
    this.sessionResetHandlers.add(handler);
    return () => this.sessionResetHandlers.delete(handler);
  }

  private bumpSessionEpoch(): void {
    for (const handler of this.sessionResetHandlers) {
      handler();
    }
    this.sessionEpochSignal.update(n => n + 1);
  }

  csrfToken(): Observable<string> {
    return this.http.get<AntiforgeryToken>('/api/auth/csrf').pipe(map(response => response.token));
  }

  async start() {
    if (this.destroyed) {
      return false;
    }
    try {
      const payload = await createIdentityStartPayload();
      const response = await postWithCsrf<IdentityNavigation>(this.http, '/auth/identity/start', payload, {
        timeoutMs: this.timeouts.mutationMs,
        destroyed$: this.destroyed$,
        isAllowed: () => !this.destroyed,
      });
      if (response === CHECK_CANCELLED || this.destroyed) {
        return false;
      }
      location.assign(resolveSafeNavigationUrl(response.navigationUrl));
      return true;
    } catch {
      clearTabProof();
      if (!this.destroyed) {
        this.store.dispatch(changed({ state: 'unavailable' }));
      }
      return false;
    }
  }

  grantNextNavigation(): void { this.verifiedNavigationPending = true; }

  consumeVerifiedNavigation(): boolean {
    if (!this.verifiedNavigationPending) {
      return false;
    }
    this.verifiedNavigationPending = false;
    return true;
  }

  isBypassingLeaveGuard(): boolean { return this.bypassingLeaveGuard; }

  revalidate(cycle: number | null = this.visibilityCycle): Promise<boolean> { return this.check(false, false, true, cycle); }

  async check(complete = false, failed = false, conceal = false, cycle: number | null = null): Promise<boolean> {
    if (this.destroyed) {
      return false;
    }
    if (complete || failed) {
      this.invalidatePendingChecks();
      return this.runCheck(complete, failed, false, true);
    }
    const isVisible = this.document.visibilityState !== 'hidden';
    const shouldConceal = conceal || this.revalidationDegradedSignal() || this.resumeVerificationRequiredSignal();
    if (canReusePendingSessionCheck(this.pending, shouldConceal, cycle, isVisible)) {
      return (this.pending as PendingCheckState).run;
    }
    if (shouldConceal && this.pending) {
      this.invalidatePendingChecks();
    }
    const run = this.runCheck(false, false, shouldConceal, isVisible);
    this.pending = { run, concealing: shouldConceal, cycle, visible: isVisible };
    try {
      return await run;
    } finally {
      if (this.pending?.run === run) {
        this.pending = null;
        this.sync = clearPendingSync(this.sync);
      }
    }
  }

  private invalidatePendingChecks(): void {
    this.checkGeneration += 1;
    this.pending = null;
    this.sync = clearPendingSync(this.sync);
    this.verifyingSession = false;
    this.verifyingComplete = false;
    this.checkCancel?.next();
    this.checkCancel?.complete();
    this.checkCancel = null;
    if (!this.destroyed) {
      this.revalidatingSignal.set(false);
    }
  }

  private runCheck(complete: boolean, failed: boolean, conceal: boolean, startedVisible: boolean): Promise<boolean> {
    const wasAuthenticated = this.state() === 'authenticated';
    const wasConcealed = conceal || this.sensitiveViewConcealed();
    if (conceal && wasAuthenticated) {
      this.revalidatingSignal.set(true);
    }
    if (complete || failed) {
      return this.runCompleteAndVerify(failed, wasAuthenticated, wasConcealed, startedVisible);
    }
    return this.verifyCurrentSession(false, wasAuthenticated, wasConcealed, startedVisible);
  }

  private async runCompleteAndVerify(
    failed: boolean, wasAuthenticated: boolean, wasConcealed: boolean, startedVisible: boolean,
  ): Promise<boolean> {
    try {
      if (!(await this.completeIdentityProof(failed)) || this.destroyed) {
        return false;
      }
    } catch (error) {
      if (!this.destroyed) {
        await this.handleCheckError(error, true, wasAuthenticated);
      }
      return false;
    }
    this.invalidatePendingChecks();
    return this.verifyCurrentSession(true, wasAuthenticated, wasConcealed, startedVisible);
  }

  private async verifyCurrentSession(complete: boolean, wasAuthenticated: boolean, wasConcealed: boolean, startedVisible: boolean) {
    const gen = this.checkGeneration;
    this.verifyingSession = true;
    this.verifyingComplete = complete;
    try {
      const nextTag = await resolveVerifiedSessionTag(this.http, {
        timeoutMs: this.timeouts.sessionCheckMs,
        isStale: () => this.destroyed || this.checkGeneration !== gen,
        getVersion: () => this.sessionChangeVersion,
        setCancel: cancel => {
          if (this.checkGeneration === gen) {
            this.checkCancel = cancel;
          }
        },
        shouldRetryForTag: tag => this.consumeCoalescedExpectation(tag),
        shouldRetryForDenied: () => this.consumeCoalescedExpectation(),
      });
      if (nextTag === CHECK_CANCELLED || this.destroyed || this.checkGeneration !== gen) {
        return false;
      }
      await this.applyAuthenticatedSession(nextTag, complete, wasAuthenticated, wasConcealed, startedVisible);
      return true;
    } catch (error) {
      if (!this.destroyed && this.checkGeneration === gen) {
        await this.handleCheckError(error, complete, wasAuthenticated);
      }
      return false;
    } finally {
      if (this.checkGeneration === gen) {
        this.verifyingSession = false;
        this.verifyingComplete = false;
        this.sync = { ...this.sync, coalescedExpectedTag: null };
        if (!this.destroyed) {
          this.revalidatingSignal.set(false);
        }
      }
    }
  }

  private consumeCoalescedExpectation(receivedTag?: string): boolean {
    const outcome = consumeSyncExpectation(this.sync, receivedTag);
    this.sync = outcome.sync;
    return outcome.retry;
  }

  private async completeIdentityProof(failed: boolean): Promise<boolean> {
    const tabSecret = sessionStorage.getItem(TAB_PROOF_KEY);
    sessionStorage.removeItem(TAB_PROOF_KEY);
    if (failed || !tabSecret) {
      if (!this.destroyed) {
        this.store.dispatch(changed({ state: 'failed' }));
      }
      return false;
    }
    const ok = await runLockedAuthMutation(this.http, '/auth/identity/complete', { tabSecret } satisfies IdentityCompletion, {
      lockAcquireMs: this.timeouts.lockAcquireMs,
      mutationMs: this.timeouts.mutationMs,
      destroyed$: this.destroyed$,
      isDestroyed: () => this.destroyed,
      isAllowed: () => !this.destroyed,
      onUncertainError: () => postSessionBroadcast(this.channel, { kind: 'replaced', tag: null }),
    });
    if (!ok) {
      return false;
    }
    this.sync = { ...this.sync, announcedTag: null };
    postSessionBroadcast(this.channel, { kind: 'replaced', tag: null });
    return true;
  }

  private async applyAuthenticatedSession(
    nextTag: string, complete: boolean, wasAuthenticated: boolean, wasConcealed: boolean, startedVisible: boolean,
  ): Promise<void> {
    const previousTag = this.sessionTagSignal();
    const replaced = previousTag !== null && previousTag !== nextTag;
    const transition = complete || replaced;
    const visibleNow = startedVisible && this.document.visibilityState !== 'hidden';
    const settled = settleAuthenticatedSync(this.sync, nextTag, complete, replaced);
    this.revalidatingSignal.set(false);
    this.revalidationDegradedSignal.set(false);
    this.sync = settled.sync;
    if (transition || visibleNow) {
      this.resumeVerificationRequiredSignal.set(false);
    }
    this.sessionTagSignal.set(nextTag);
    if (transition) {
      this.logoutPendingSignal.set(false);
      this.logoutErrorSignal.set(false);
      this.bumpSessionEpoch();
    }
    this.store.dispatch(changed({ state: 'authenticated' }));
    if (settled.broadcastTag !== null) {
      postSessionBroadcast(this.channel, { kind: 'replaced', tag: settled.broadcastTag });
    } else if (!transition && wasAuthenticated && wasConcealed && visibleNow) {
      this.sessionVerifiedEpochSignal.update(n => n + 1);
    }
    if (replaced && !complete) {
      await this.navigateAfterReplacement();
    }
  }

  private async navigateAfterReplacement(): Promise<void> {
    if (this.destroyed || !this.router.url.startsWith('/app')) {
      return;
    }
    this.bypassingLeaveGuard = true;
    try {
      await this.router.navigateByUrl('/app', { replaceUrl: true });
    } finally {
      this.bypassingLeaveGuard = false;
    }
  }

  private clearConcealmentFlags(): void {
    this.revalidationDegradedSignal.set(false);
    this.resumeVerificationRequiredSignal.set(false);
    this.logoutPendingSignal.set(false);
    this.logoutErrorSignal.set(false);
  }

  private handleCheckError(error: unknown, complete: boolean, wasAuthenticated: boolean): Promise<boolean> | null {
    const denied = error instanceof HttpErrorResponse && error.status === 401;
    if (!denied && !complete && wasAuthenticated) {
      this.revalidationDegradedSignal.set(true);
      return null;
    }
    this.clearConcealmentFlags();
    const state = denied ? (complete ? 'failed' : 'anonymous') : 'unavailable';
    if (denied) {
      const departedTag = this.sessionTagSignal();
      this.invalidatePendingChecks();
      this.sync = INITIAL_SYNC_STATE;
      this.sessionTagSignal.set(null);
      this.bumpSessionEpoch();
      if (departedTag !== null) {
        postSessionBroadcast(this.channel, { kind: 'logout', tag: departedTag });
      }
    }
    this.store.dispatch(changed({ state }));
    if (denied && !complete && !this.destroyed && this.router.url.startsWith('/app')) {
      return this.router.navigateByUrl('/sign-in', { replaceUrl: true });
    }
    return null;
  }

  private finishLocalSignOut(nextState: 'anonymous' | 'expired', broadcastTag: string | null): void {
    this.invalidatePendingChecks();
    this.sync = INITIAL_SYNC_STATE;
    this.verifiedNavigationPending = false;
    this.clearConcealmentFlags();
    clearTabProof();
    this.sessionTagSignal.set(null);
    this.bumpSessionEpoch();
    this.store.dispatch(changed({ state: nextState }));
    if (broadcastTag !== null) {
      postSessionBroadcast(this.channel, { kind: 'logout', tag: broadcastTag });
    }
  }

  async expireSession(broadcast = true): Promise<void> {
    if (this.destroyed) {
      return;
    }
    const departedTag = this.sessionTagSignal();
    this.finishLocalSignOut('expired', broadcast ? departedTag : null);
    await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
  }

  async logout(): Promise<boolean> {
    if (this.destroyed) {
      return false;
    }
    const initiatingEpoch = this.sessionEpochSignal();
    const departedTag = this.sessionTagSignal();
    const isOwner = () =>
      !this.destroyed && this.sessionEpochSignal() === initiatingEpoch && this.sessionTagSignal() === departedTag;
    this.logoutPendingSignal.set(true);
    this.invalidatePendingChecks();
    this.logoutErrorSignal.set(false);
    try {
      const extraHeaders = departedTag !== null ? { 'X-Session-Tag': departedTag } : undefined;
      const sent = await runLockedAuthMutation(this.http, '/api/auth/logout', {}, {
        extraHeaders,
        lockAcquireMs: this.timeouts.lockAcquireMs,
        mutationMs: this.timeouts.mutationMs,
        destroyed$: this.destroyed$,
        isDestroyed: () => this.destroyed,
        isAllowed: isOwner,
        onUncertainError: () => postSessionBroadcast(this.channel, { kind: 'logout', tag: null }),
      });
      if (!sent || !isOwner()) {
        return false;
      }
      this.finishLocalSignOut('anonymous', departedTag);
      await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
      return true;
    } catch (error) {
      return this.handleLogoutError(error, isOwner);
    }
  }

  private async handleLogoutError(error: unknown, isOwner: () => boolean): Promise<boolean> {
    if (!isOwner()) {
      return false;
    }
    if (error instanceof HttpErrorResponse && error.status === 401) {
      this.finishLocalSignOut('expired', null);
      await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
      return true;
    }
    this.logoutErrorSignal.set(true);
    this.revalidationDegradedSignal.set(true);
    this.invalidatePendingChecks();
    this.visibilityCycle += 1;
    await this.revalidate(this.visibilityCycle);
    if (isOwner()) {
      this.logoutPendingSignal.set(false);
    }
    return !this.destroyed && this.state() !== 'authenticated';
  }

  private restartRevalidation(nextSync: CrossTabSyncState): void {
    this.visibilityCycle += 1;
    this.invalidatePendingChecks();
    if (this.document.visibilityState === 'hidden') {
      this.sync = clearPendingSync(nextSync);
      this.resumeVerificationRequiredSignal.set(true);
      return;
    }
    this.sync = nextSync;
    void this.revalidate(this.visibilityCycle);
  }

  private handleBroadcastMessage(payload: SessionBroadcastMessage | null | undefined): void {
    const message = normalizeSessionBroadcast(payload);
    if (!message) {
      return;
    }
    const currentTag = this.sessionTagSignal();
    const verifyingFresh = this.verifyingSession && (currentTag === null || this.verifyingComplete);
    const action = classifySessionBroadcast(
      message, currentTag, this.state() === 'authenticated', verifyingFresh, this.sync.unresolvedTarget,
    );
    if (action === 'expire') {
      void this.expireSession(false);
    } else if (action === 'restartBootstrap') {
      const next = reduceBootstrapBroadcast(this.sync, message);
      this.sync = next.sync;
      if (next.restart) {
        this.sessionChangeVersion += 1;
        this.checkCancel?.next();
      }
    } else if (action === 'revalidate') {
      if (message.kind !== 'replaced') {
        this.restartRevalidation(reduceLogoutRevalidateBroadcast(this.sync, message.tag, currentTag));
        return;
      }
      const next = reduceReplacedBroadcast(this.sync, message.tag, this.verifyingSession && Boolean(this.pending?.visible));
      if (next.coalesce) {
        this.sync = next.sync;
      } else {
        this.restartRevalidation(next.sync);
      }
    }
  }

  private setupVisibilityRevalidation(): void {
    const onHide = () => {
      if (this.state() === 'authenticated') {
        this.visibilityCycle += 1;
        this.resumeVerificationRequiredSignal.set(true);
        this.invalidatePendingChecks();
      }
    };
    const onShow = () => {
      if (this.state() === 'authenticated') {
        if (!this.pending?.visible) {
          this.visibilityCycle += 1;
          this.invalidatePendingChecks();
          this.sync = resumeSyncFromHidden(this.sync);
        }
        void this.revalidate(this.visibilityCycle);
      }
    };
    attachVisibilityListeners(this.document, onHide, onShow, fn => this.destroyRef.onDestroy(fn));
  }
}
