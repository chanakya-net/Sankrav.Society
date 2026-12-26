import type {
  AntiforgeryToken, IdentityCompletion, IdentityNavigation, IdentityStart, SocietySession,
} from '@sankrav.society/api';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Store, createAction, createReducer, on, props } from '@ngrx/store';
import { firstValueFrom } from 'rxjs';

type Session = 'anonymous' | 'authenticated' | 'failed' | 'unavailable' | 'logoutFailed';
const changed = createAction('[Session] Checked', props<{ state: Session }>());
export const sessionReducer = createReducer<Session>('anonymous', on(changed, (_, action) => action.state));

const key = 'society.login.tab';
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

@Injectable({ providedIn: 'root' })
export class Login {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly store = inject(Store<{ session: Session }>);
  readonly state = this.store.selectSignal(s => s.session);

  private async post<T>(path: string, body: object) {
    const { token } = await firstValueFrom(this.http.get<AntiforgeryToken>('/api/auth/csrf'));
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

  async check(complete = false, failed = false) {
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
      this.store.dispatch(changed({ state: 'authenticated' }));
      return true;
    } catch (error) {
      const denied = error instanceof HttpErrorResponse && error.status === 401;
      const state = denied ? (complete ? 'failed' : 'anonymous') : 'unavailable';
      this.store.dispatch(changed({ state }));
      return false;
    }
  }

  async logout() {
    try {
      await this.post('/api/auth/logout', {});
      this.clearProof();
      this.store.dispatch(changed({ state: 'anonymous' }));
      await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
    } catch {
      this.store.dispatch(changed({ state: 'logoutFailed' }));
    }
  }
}
