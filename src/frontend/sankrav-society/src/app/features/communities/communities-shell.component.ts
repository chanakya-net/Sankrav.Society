import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
  type ElementRef,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  LucideChevronsUpDown,
  LucideHouse,
  LucideLayoutGrid,
  LucideLogOut,
  LucideMenu,
  LucidePanelLeftClose,
  LucidePanelLeftOpen,
  LucidePlus,
  LucideSettings,
  LucideX,
} from '@lucide/angular';
import {
  IbButtonDirective,
  IbConfirmHostComponent,
  IbConfirmService,
  IbErrorBannerComponent,
  IbThemeToggleComponent,
} from '@sankrav.society/ui';
import { IbThemeService } from '@sankrav.society/ui/theme';
import { BrnPopover, BrnPopoverContent, BrnPopoverTrigger } from '@spartan-ng/brain/popover';
import {
  BrnSheet,
  BrnSheetClose,
  BrnSheetContent,
  BrnSheetOverlay,
  BrnSheetTitle,
} from '@spartan-ng/brain/sheet';
import { filter } from 'rxjs';
import { Login } from '../../core/login';
import { CommunitiesStore } from './communities.store';
import { CommunitySwitcherComponent } from './home/community-switcher.component';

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
    IbThemeToggleComponent,
    BrnPopover,
    BrnPopoverContent,
    BrnPopoverTrigger,
    BrnSheet,
    BrnSheetClose,
    BrnSheetContent,
    BrnSheetOverlay,
    BrnSheetTitle,
    CommunitySwitcherComponent,
    LucideChevronsUpDown,
    LucideHouse,
    LucideLayoutGrid,
    LucideLogOut,
    LucideMenu,
    LucidePanelLeftClose,
    LucidePanelLeftOpen,
    LucidePlus,
    LucideSettings,
    LucideX,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './communities-shell.component.html',
  styleUrl: './communities-shell.component.scss',
})
export class CommunitiesShellComponent {
  protected readonly login = inject(Login);
  protected readonly store = inject(CommunitiesStore);
  protected readonly theme = inject(IbThemeService);
  protected readonly signingOut = signal(false);
  protected readonly sidebarCollapsed = signal(false);
  protected readonly accountMenuOpen = signal(false);
  protected readonly mobileDrawerOpen = signal(false);

  private readonly router = inject(Router);
  private readonly confirm = inject(IbConfirmService);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly headerMenuBtn = viewChild<ElementRef<HTMLButtonElement>>('headerMenuBtn');
  private readonly currentUrl = signal(this.router.url);
  private lastDrawerOpener: HTMLElement | null = null;

  protected readonly activeDetail = computed(() => this.store.activeDetail());

  private readonly routePath = computed(() => this.currentUrl().split(/[?#]/, 1)[0]);

  protected readonly isCreateRoute = computed(() => this.routePath() === '/app/communities/new');

  protected readonly isListRoute = computed(() => this.routePath() === '/app/communities');

  protected readonly isSettingsRoute = computed(() =>
    /^\/app\/communities\/[^/]+\/settings$/.test(this.routePath()),
  );

  protected readonly isHomeRoute = computed(
    () =>
      !this.isCreateRoute() &&
      !this.isListRoute() &&
      !this.isSettingsRoute() &&
      this.routePath().startsWith('/app/communities/'),
  );

  /** The open community on its home or settings page. */
  protected readonly openCommunity = computed(() =>
    this.isHomeRoute() || this.isSettingsRoute() ? this.activeDetail() : null,
  );

  protected readonly homeTarget = computed(() => {
    const active = this.activeDetail();
    return active ? ['/app/communities', active.id] : ['/app'];
  });

  protected readonly brandTarget = computed(() => {
    const active = this.openCommunity();
    return active ? ['/app/communities', active.id] : ['/app/communities'];
  });

  protected readonly createReturnState = computed(() => {
    const active = this.openCommunity();
    return active ? { returnTo: `/app/communities/${active.id}` } : { returnTo: '/app/communities' };
  });

  protected readonly breadcrumb = computed<{ key: string | null; text: string | null }>(() => {
    if (this.isCreateRoute()) {
      return { key: 'communities.create.title', text: null };
    }
    if (this.isListRoute()) {
      return { key: 'communities.list.title', text: null };
    }
    if (this.isSettingsRoute()) {
      return { key: 'communities.settings.title', text: null };
    }
    const active = this.activeDetail();
    if (active) {
      return { key: null, text: active.name };
    }
    return { key: 'communities.list.title', text: null };
  });

  protected readonly noticeView = computed(() => {
    const notice = this.store.notice();
    if (!notice) {
      return null;
    }
    if (notice.kind === 'created') {
      const key =
        notice.ownersCount === 0
          ? 'communities.notices.createdNoFlats'
          : notice.ownersCount === 1
            ? 'communities.notices.createdOneFlat'
            : 'communities.notices.createdManyFlats';
      return {
        tone: 'success' as const,
        key,
        params: { name: notice.name, count: notice.ownersCount },
      };
    }
    if (notice.kind === 'ownersAdded') {
      const key =
        notice.count === 1
          ? 'communities.notices.ownersAddedOne'
          : 'communities.notices.ownersAddedMany';
      return {
        tone: 'success' as const,
        key,
        params: { name: notice.name, count: notice.count },
      };
    }
    if (notice.kind === 'renamed') {
      return {
        tone: 'success' as const,
        key: 'communities.notices.renamed',
        params: { name: notice.name },
      };
    }
    if (notice.kind === 'maintenanceSaved') {
      return this.store.registerConcealed() ? null : {
        tone: 'success' as const,
        key: 'communities.notices.maintenanceSaved',
        params: { unit: notice.unitNumber },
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
      .subscribe(event => {
        this.currentUrl.set(event.urlAfterRedirects);
        this.mobileDrawerOpen.set(false);
        this.accountMenuOpen.set(false);
        this.focusRouteHeading();
      });
    const unregister = this.login.registerSessionResetHandler(() => this.confirm.cancel());
    this.destroyRef.onDestroy(unregister);
  }

  protected toggleSidebar(): void {
    this.sidebarCollapsed.update(v => !v);
  }

  protected onAccountPopoverState(state: 'open' | 'closed'): void {
    this.accountMenuOpen.set(state === 'open');
  }

  protected openMobileDrawer(opener?: HTMLElement | null): void {
    this.lastDrawerOpener = opener ?? null;
    this.mobileDrawerOpen.set(true);
  }

  protected closeMobileDrawer(restoreFocus = false): void {
    this.mobileDrawerOpen.set(false);
    if (restoreFocus) {
      this.restoreDrawerFocus();
    }
  }

  protected onSheetClosed(): void {
    if (this.mobileDrawerOpen()) {
      this.mobileDrawerOpen.set(false);
    }
    this.restoreDrawerFocus();
  }

  protected async logout(): Promise<void> {
    if (this.signingOut()) {
      return;
    }
    this.accountMenuOpen.set(false);
    this.mobileDrawerOpen.set(false);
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

  private restoreDrawerFocus(): void {
    afterNextRender(
      () => {
        const active = this.document.activeElement;
        if (active && active !== this.document.body && !active.closest('.ib-sheet-drawer, .ib-sheet-pane')) {
          return;
        }
        const target = this.lastDrawerOpener?.isConnected
          ? this.lastDrawerOpener
          : this.headerMenuBtn()?.nativeElement;
        target?.focus();
      },
      { injector: this.injector },
    );
  }

  private focusRouteHeading(): void {
    setTimeout(() => {
      const heading = this.document.querySelector<HTMLElement>('[data-route-heading]');
      heading?.focus();
    }, 0);
  }
}
