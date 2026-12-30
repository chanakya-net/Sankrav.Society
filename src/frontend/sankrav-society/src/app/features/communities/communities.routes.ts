import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { Routes } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { CommunitiesShellComponent } from './communities-shell.component';
import { confirmLeaveCommunityGuard } from './communities.guards';
import { CommunitiesStore } from './communities.store';
import communitiesEn from './i18n/en.json';

export const communitiesRoutes: Routes = [
  {
    path: '',
    component: CommunitiesShellComponent,
    providers: [
      CommunitiesStore,
      provideEnvironmentInitializer(() => {
        inject(TranslocoService).setTranslation({ communities: communitiesEn }, 'en', { merge: true });
      }),
    ],
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./entry/communities-entry.component').then(m => m.CommunitiesEntryComponent),
      },
      {
        path: 'communities',
        children: [
          {
            path: '',
            pathMatch: 'full',
            loadComponent: () =>
              import('./list/communities-list.component').then(m => m.CommunitiesListComponent),
          },
          {
            path: 'new',
            canDeactivate: [confirmLeaveCommunityGuard],
            loadComponent: () =>
              import('./create/community-create.component').then(m => m.CommunityCreateComponent),
          },
          {
            path: ':id/settings',
            canDeactivate: [confirmLeaveCommunityGuard],
            loadComponent: () =>
              import('./settings/community-settings.component').then(m => m.CommunitySettingsComponent),
          },
          {
            path: ':id',
            canDeactivate: [confirmLeaveCommunityGuard],
            loadComponent: () =>
              import('./home/community-home.component').then(m => m.CommunityHomeComponent),
          },
        ],
      },
      { path: '**', redirectTo: '' },
    ],
  },
];
