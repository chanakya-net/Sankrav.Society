import { inject } from '@angular/core';
import { Router, type CanActivateFn, type Routes } from '@angular/router';
import { Login } from './core/login';

const protect: CanActivateFn = async () => {
  const router = inject(Router);
  return (await inject(Login).check()) || router.parseUrl('/sign-in');
};

export const routes: Routes = [
  { path: 'sign-in', loadComponent: () => import('./features/login').then(m => m.SignIn) },
  { path: 'app', canActivate: [protect], loadComponent: () => import('./features/signed-in').then(m => m.SignedIn) },
  { path: '**', redirectTo: 'sign-in' },
];
