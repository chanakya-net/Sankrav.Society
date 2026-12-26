import { inject } from '@angular/core';
import { Router, type CanActivateFn, type Routes } from '@angular/router';
import { Login } from './core/login';

const protect: CanActivateFn = async () => {
  const login = inject(Login);
  if (login.consumeVerifiedNavigation()) {
    return true;
  }
  const router = inject(Router);
  return (await login.check()) || router.parseUrl('/sign-in');
};

export const routes: Routes = [
  { path: 'sign-in', loadComponent: () => import('./features/login').then(m => m.SignIn) },
  {
    path: 'app',
    canActivate: [protect],
    loadChildren: () =>
      import('./features/communities/communities.routes').then(m => m.communitiesRoutes),
  },
  { path: '**', redirectTo: 'sign-in' },
];
