import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { IbThemeService } from '@sankrav.society/ui/theme';
import { throwError } from 'rxjs';
import { App } from './app';
import { appConfig } from './app.config';

describe('App', () => {
  it('mounts the root outlet and renders the split sign-in screen with translated brand', async () => {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        ...appConfig.providers,
        {
          provide: HttpClient,
          useValue: {
            get: () => throwError(() => new HttpErrorResponse({ status: 401 })),
            post: () => throwError(() => new HttpErrorResponse({ status: 401 })),
          },
        },
      ],
    });

    const appFixture = TestBed.createComponent(App);
    await appFixture.whenStable();
    expect(appFixture.nativeElement.querySelector('router-outlet')).not.toBeNull();

    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/sign-in');
    await harness.fixture.whenStable();
    harness.detectChanges();

    const root = harness.routeNativeElement as HTMLElement;
    expect(root.querySelector('h1')?.textContent).toContain('Sign in to Sankrav Society');
    expect(root.querySelector('.auth-topbar__brand')?.getAttribute('alt')).toBe('Sankrav Society');
    expect(root.querySelector('.auth-visual__brand')?.getAttribute('src')).toBe('brand/logo-on-dark.svg');

    const theme = TestBed.inject(IbThemeService);
    theme.setPreference('light');
    theme.setPalette('lagoon');
    harness.detectChanges();
    expect(root.querySelector('.auth-visual__brand')?.getAttribute('src')).toBe('brand/logo.svg');
    theme.setPreference('dark');
    harness.detectChanges();
    expect(root.querySelector('.auth-visual__brand')?.getAttribute('src')).toBe('brand/logo-on-dark.svg');
    theme.setPalette('ib-default');
    theme.setPreference('light');
  });
});
