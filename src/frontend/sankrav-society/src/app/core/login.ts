import type {
  AntiforgeryToken,
  IdentityCompletion,
  IdentityNavigation,
  IdentityStart,
  SocietySession,
} from '@sankrav.society/api';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Store, createAction, createReducer, on, props } from '@ngrx/store';
import { firstValueFrom, map, type Observable } from 'rxjs';

export type Session = 'anonymous' | 'authenticated' | 'failed' | 'unavailable' | 'logoutFailed' | 'expired';
const changed = createAction('[Session] Checked', props<{ state: Session }>());
export const sessionReducer = createReducer<Session>('anonymous', on(changed, (_, action) => action.state));

const key = 'society.login.tab';
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

@Injectable({ providedIn: 'root' })
export class Login {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly store = inject(Store<{ session: Session }>);
  readonly state = this.store.selectSignal(s => s.session);
  private readonly sessionEpochSignal = signal(0);
  readonly sessionEpoch = this.sessionEpochSignal.asReadonly();

  private pendingCheck: Promise<boolean> | null = null;
  private verifiedNavigationPending = false;

  csrfToken(): Observable<string> {
    return this.http.get<AntiforgeryToken>('/api/auth/csrf').pipe(map(response => response.token));
  }

  private async post<T>(path: string, body: object) {
    const token = await firstValueFrom(this.csrfToken());
    return firstValueFrom(this.http.post<T>(path, body, { headers: { 'X-CSRF': token } }));
  }

  async start() {
    try {
      const secret = encode(crypto.getRandomValues(new Uint8Array(32)));
      sessionStorage.setItem(key, secret);
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
      const { navigationUrl } = await this.post<IdentityNavigation>('/auth/identity/start', {
        tabDigest: encode(new Uint8Array(digest)),
        returnPage: '/app',
        requireMfa: true,
      } satisfies IdentityStart);
      const destination = new URL(navigationUrl, location.origin);
      if (destination.protocol !== 'https:' && destination.origin !== location.origin) {
        throw new Error();
      }
      location.assign(destination.href);
      return true;
    } catch {
      this.clearProof();
      this.store.dispatch(changed({ state: 'unavailable' }));
      return false;
    }
  }

  private clearProof() {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Storage may be disabled by the browser. Server attempts expire independently.
    }
  }

  grantNextNavigation(): void {
    this.verifiedNavigationPending = true;
  }

  consumeVerifiedNavigation(): boolean {
    if (!this.verifiedNavigationPending) {
      return false;
    }
    this.verifiedNavigationPending = false;
    return true;
  }

  async check(complete = false, failed = false): Promise<boolean> {
    if (!complete && !failed && this.pendingCheck) {
      return this.pendingCheck;
    }
    const run = this.runCheck(complete, failed);
    if (!complete && !failed) {
      this.pendingCheck = run;
      try {
        return await run;
      } finally {
        if (this.pendingCheck === run) {
          this.pendingCheck = null;
        }
      }
    }
    return run;
  }

  private async runCheck(complete: boolean, failed: boolean): Promise<boolean> {
    try {
      if (complete || failed) {
        const tabSecret = sessionStorage.getItem(key);
        sessionStorage.removeItem(key);
        if (failed || !tabSecret) {
          this.store.dispatch(changed({ state: 'failed' }));
          return false;
        }
        await this.post('/auth/identity/complete', { tabSecret } satisfies IdentityCompletion);
      }
      const session = await firstValueFrom(this.http.get<SocietySession>('/api/auth/session'));
      if (session.authenticated !== true) {
        throw new Error();
      }
      if (complete) {
        this.sessionEpochSignal.update(n => n + 1);
      }
      this.store.dispatch(changed({ state: 'authenticated' }));
      return true;
    } catch (error) {
      const denied = error instanceof HttpErrorResponse && error.status === 401;
      const state = denied ? (complete ? 'failed' : 'anonymous') : 'unavailable';
      if (denied) {
        this.sessionEpochSignal.update(n => n + 1);
      }
      this.store.dispatch(changed({ state }));
      return false;
    }
  }

  async expireSession(): Promise<void> {
    this.verifiedNavigationPending = false;
    this.clearProof();
    this.sessionEpochSignal.update(n => n + 1);
    this.store.dispatch(changed({ state: 'expired' }));
    await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
  }

  async logout(): Promise<boolean> {
    try {
      await this.post('/api/auth/logout', {});
      this.verifiedNavigationPending = false;
      this.clearProof();
      this.sessionEpochSignal.update(n => n + 1);
      this.store.dispatch(changed({ state: 'anonymous' }));
      await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
      return true;
    } catch {
      this.store.dispatch(changed({ state: 'logoutFailed' }));
      return false;
    }
  }
}
