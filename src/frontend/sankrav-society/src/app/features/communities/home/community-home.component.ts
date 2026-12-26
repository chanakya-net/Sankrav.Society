import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  computed,
  inject,
  signal,
  type OnDestroy,
  type OnInit,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { LucideChevronRight, LucidePencil, LucideUserPlus } from '@lucide/angular';
import { IbButtonDirective, IbErrorBannerComponent, IbTagComponent } from '@sankrav.society/ui';
import { map, skip } from 'rxjs';
import { Login } from '../../../core/login';
import type { HasUnsavedWork } from '../communities.guards';
import { CommunitiesStore } from '../communities.store';
import { CommunityRoleTagsComponent } from '../shared/community-role-tags.component';
import { CommunityAddOwnersDialogComponent } from './community-add-owners-dialog.component';
import { CommunityOwnersRegisterComponent } from './community-owners-register.component';
import { CommunityRenameDialogComponent } from './community-rename-dialog.component';

@Component({
  selector: 'app-community-home',
  standalone: true,
  imports: [
    RouterLink,
    TranslocoDirective,
    IbButtonDirective,
    IbErrorBannerComponent,
    IbTagComponent,
    CommunityRoleTagsComponent,
    CommunityAddOwnersDialogComponent,
    CommunityOwnersRegisterComponent,
    CommunityRenameDialogComponent,
    LucideChevronRight,
    LucidePencil,
    LucideUserPlus,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
  templateUrl: './community-home.component.html',
  styleUrl: './community-home.component.scss',
})
export class CommunityHomeComponent implements OnInit, OnDestroy, HasUnsavedWork {
  protected readonly store = inject(CommunitiesStore);
  private readonly login = inject(Login);
  protected readonly sessionConcealed = this.login.sensitiveViewConcealed;
  protected readonly sessionShowRetry = this.login.showReverifyRetry;
  protected readonly registerConcealed = computed(
    () => this.login.sensitiveViewConcealed() || this.store.ownersReverifyRequired(),
  );
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);

  protected readonly renameOpen = signal(false);
  protected readonly renameDirty = signal(false);
  protected readonly addOwnersOpen = signal(false);
  protected readonly addOwnersDirty = signal(false);
  protected readonly detail = computed(() => this.store.activeDetail());

  protected readonly createReturnState = computed(() => {
    const current = this.detail();
    return current ? { returnTo: `/app/communities/${current.id}` } : { returnTo: '/app/communities' };
  });

  constructor() {
    toObservable(this.login.sessionEpoch)
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => this.resetDialogs());
    toObservable(this.store.accessGeneration)
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => this.resetDialogs());
  }

  private resetDialogs(): void {
    this.renameOpen.set(false);
    this.renameDirty.set(false);
    this.addOwnersOpen.set(false);
    this.addOwnersDirty.set(false);
  }

  ngOnInit(): void {
    const id$ = this.route.paramMap.pipe(
      map(params => {
        this.resetDialogs();
        return params.get('id');
      }),
    );
    this.store.loadDetail(id$, { injector: this.injector });
  }

  ngOnDestroy(): void {
    this.store.leaveHome();
  }

  isSaving(): boolean {
    return (
      this.store.renameStatus() === 'submitting' ||
      this.store.addOwnersStatus() === 'submitting'
    );
  }

  isDirty(): boolean {
    return (
      (this.renameOpen() && this.store.canRename() && this.renameDirty()) ||
      (this.addOwnersOpen() && this.store.canManageOwners() && this.addOwnersDirty())
    );
  }

  hasAmbiguousRetry(): boolean {
    return (
      this.addOwnersOpen() &&
      this.store.canManageOwners() &&
      this.store.hasAmbiguousAddOwnersRetry()
    );
  }

  discardMessageKey(): string {
    if (this.addOwnersOpen() && this.store.canManageOwners() && this.addOwnersDirty()) {
      return this.store.hasAmbiguousAddOwnersRetry()
        ? 'communities.confirm.discardAddOwnersAmbiguousMessage'
        : 'communities.confirm.discardAddOwnersMessage';
    }
    return 'communities.confirm.discardRenameMessage';
  }

  clearUnsavedWork(): void {
    this.resetDialogs();
    this.store.clearRenameState();
    this.store.clearAddOwnersState();
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.isSaving() || this.isDirty()) {
      event.preventDefault();
    }
  }

  protected openAddOwners(): void {
    if (!this.store.canManageOwners() || this.isSaving()) {
      return;
    }
    this.addOwnersDirty.set(false);
    this.addOwnersOpen.set(true);
  }

  protected closeAddOwners(): void {
    this.addOwnersOpen.set(false);
    this.addOwnersDirty.set(false);
  }

  protected openRename(): void {
    if (!this.store.canRename() || this.isSaving()) {
      return;
    }
    this.renameDirty.set(false);
    this.renameOpen.set(true);
  }

  protected closeRename(): void {
    this.renameOpen.set(false);
    this.renameDirty.set(false);
  }

  protected retry(): void {
    const currentId = this.route.snapshot.paramMap.get('id');
    if (currentId) {
      this.store.loadDetail(currentId);
    }
  }

  protected retryOwners(): void {
    const current = this.detail();
    if (current && this.store.canManageOwners()) {
      this.store.loadOwners({
        communityId: current.id,
        query: this.store.ownersQuery(),
        reverify: this.store.ownersReverifyRequired(),
      });
    }
  }

  protected onOwnersSearch(query: string): void {
    this.store.searchOwners(query);
  }

  protected onLoadMoreOwners(): void {
    this.store.loadMoreOwners();
  }

  protected retrySession(): void {
    void this.login.revalidate();
  }
}
