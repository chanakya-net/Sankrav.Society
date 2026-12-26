import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { LucideBuilding2, LucideLogOut, LucideX } from '@lucide/angular';
import { IbButtonDirective, IbConfirmHostComponent, IbErrorBannerComponent } from '@sankrav.society/ui';
import { filter } from 'rxjs';
import { Login } from '../../core/login';
import { CommunitiesStore } from './communities.store';

@Component({
  selector: 'app-communities-shell',
  standalone: true,
  imports: [
    RouterLink,
    RouterOutlet,
    TranslocoDirective,
    IbButtonDirective,
    IbConfirmHostComponent,
    IbErrorBannerComponent,
    LucideBuilding2,
    LucideLogOut,
    LucideX,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './communities-shell.component.html',
  styleUrl: './communities-shell.component.scss',
})
export class CommunitiesShellComponent {
  protected readonly login = inject(Login);
  protected readonly store = inject(CommunitiesStore);
  protected readonly signingOut = signal(false);

  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly noticeView = computed(() => {
    const notice = this.store.notice();
    if (!notice) {
      return null;
    }
    if (notice.kind === 'created' || notice.kind === 'renamed') {
      return {
        tone: 'success' as const,
        key: `communities.notices.${notice.kind}`,
        params: { name: notice.name },
      };
    }
    return {
      tone: 'warn' as const,
      key: `communities.notices.${notice.kind}`,
      params: undefined,
    };
  });

  constructor() {
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        this.focusRouteHeading();
      });
  }

  protected async logout(): Promise<void> {
    if (this.signingOut()) {
      return;
    }
    this.signingOut.set(true);
    const succeeded = await this.login.logout();
    if (succeeded) {
      this.store.reset();
    }
    this.signingOut.set(false);
  }

  protected dismissNotice(): void {
    this.store.clearNotice();
  }

  private focusRouteHeading(): void {
    setTimeout(() => {
      const heading = this.document.querySelector<HTMLElement>('[data-route-heading]');
      heading?.focus();
    }, 0);
  }
}
