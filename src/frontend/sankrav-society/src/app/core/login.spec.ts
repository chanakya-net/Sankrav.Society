import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, throwError } from 'rxjs';
import { appConfig } from '../app.config';
import { Login } from './login';

async function setup(status = 401) {
  const failure = (code: number) => throwError(() => new HttpErrorResponse({ status: code }));
  const session = vi.fn(() => status === 200 ? of({ authenticated: true }) : failure(status));
  const post = vi.fn(() => of({}));
  const get = (path: string) => path.endsWith('csrf') ? of({ token: 'csrf' }) : session();
  TestBed.configureTestingModule({
    providers: [...appConfig.providers, { provide: HttpClient, useValue: { get, post } }],
  });
  const login = TestBed.inject(Login);
  const router = TestBed.inject(Router);
  const harness = await RouterTestingHarness.create();
  const click = async () => {
    await harness.fixture.whenStable();
    harness.detectChanges();
    harness.routeNativeElement?.querySelector('button')?.click();
    await harness.fixture.whenStable();
  };
  return { login, router, post, session, harness, failure, click };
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
    const { harness, post, failure, login, click } = await setup();
    await harness.navigateByUrl('/app');
    post.mockReturnValue(failure(503));
    await click();
    await vi.waitFor(() => expect(login.state()).toBe('unavailable'));
    expect(post).toHaveBeenCalledWith('/auth/identity/start',
      { tabDigest: expect.stringMatching(/^[\w-]{43}$/), returnPage: '/app', requireMfa: true },
      { headers: { 'X-CSRF': 'csrf' } });
    expect(sessionStorage.length).toBe(0);
  }, 30000);

  it('restores a session and retries a failed logout', async () => {
    const { harness, post, login, failure, click, router, session } = await setup(200);
    await harness.navigateByUrl('/sign-in');
    await vi.waitFor(() => expect(router.url).toBe('/app'));
    post.mockReturnValueOnce(failure(503));
    await click();
    expect(login.state()).toBe('logoutFailed');
    session.mockReturnValue(failure(401));
    await click();
    await vi.waitFor(() => expect(router.url).toBe('/sign-in'));
    expect(login.state()).toBe('anonymous');
  });

  it('completes once with the original tab and removes query parameters', async () => {
    const { post, harness, router, login } = await setup(200);
    sessionStorage.setItem('society.login.tab', 'proof');
    await harness.navigateByUrl('/sign-in?complete=1');
    await vi.waitFor(() => expect(router.url).toBe('/app'));
    expect(post).toHaveBeenCalledWith('/auth/identity/complete', { tabSecret: 'proof' }, { headers: { 'X-CSRF': 'csrf' } });
    expect(await login.check(true)).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
    expect(login.state()).toBe('failed');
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

it('rejects an unsafe redirect and clears the pending proof', async () => {
  const { login, post } = await setup();
  post.mockReturnValue(of({ navigationUrl: 'javascript:void(0)' }));
  expect(await login.start()).toBe(false);
  expect(sessionStorage.getItem('society.login.tab')).toBeNull();
});

it('locks the button until navigation leaves the tab', async () => {
  const { login, click, harness } = await setup();
  const start = vi.spyOn(login, 'start').mockResolvedValue(true);
  await harness.navigateByUrl('/sign-in');
  await click();
  await click();
  expect(start).toHaveBeenCalledOnce();
  expect(harness.routeNativeElement?.querySelector('button')?.getAttribute('aria-busy')).toBe('true');
});
