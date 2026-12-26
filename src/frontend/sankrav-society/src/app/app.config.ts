import { provideHttpClient } from '@angular/common/http';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { IB_THEME_APP_ID, IbThemeService } from '@sankrav.society/ui/theme';
import { inject, provideAppInitializer, isDevMode, type ApplicationConfig } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideTransloco, type TranslocoLoader } from '@jsverse/transloco';
import { provideStore } from '@ngrx/store';
import { of } from 'rxjs';
import { sessionReducer } from './core/login';
import { routes } from './app.routes';
import en from './core/en.json';

class TranslationLoader implements TranslocoLoader {
  getTranslation() {
    return of(en);
  }
}

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: IB_THEME_APP_ID, useValue: 'society' },
    provideAppInitializer(() => {
      inject(IbThemeService);
    }),
    provideAnimationsAsync(),
    provideHttpClient(),
    provideRouter(routes),
    provideStore({ session: sessionReducer }),
    provideTransloco({
      config: { availableLangs: ['en'], defaultLang: 'en', prodMode: !isDevMode() },
      loader: TranslationLoader,
    }),
  ],
};
