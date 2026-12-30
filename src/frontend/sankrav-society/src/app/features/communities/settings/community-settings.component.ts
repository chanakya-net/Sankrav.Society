import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { LucideChevronRight } from '@lucide/angular';
import { IbErrorBannerComponent, IbTagComponent } from '@sankrav.society/ui';
import { Login } from '../../../core/login';
import type { HasUnsavedWork } from '../communities.guards';
import { CommunitiesStore } from '../communities.store';
import { connectCommunityPage } from '../shared/community-page';
import { CommunityRoleTagsComponent } from '../shared/community-role-tags.component';
import { SessionCheckNoticeComponent } from '../shared/session-check-notice.component';
import { CommunityAddOwnersDialogComponent } from './community-add-owners-dialog.component';
import { CommunityRenameDialogComponent } from './community-rename-dialog.component';

@Component({
  selector: 'app-community-settings',
  standalone: true,
  imports: [
    TranslocoDirective,
    IbErrorBannerComponent,
    IbTagComponent,
    CommunityRoleTagsComponent,
    CommunityAddOwnersDialogComponent,
    CommunityRenameDialogComponent,
    SessionCheckNoticeComponent,
    LucideChevronRight,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
  templateUrl: './community-settings.component.html',
  styleUrl: './community-settings.component.scss',
})
export class CommunitySettingsComponent implements HasUnsavedWork {
  protected readonly store = inject(CommunitiesStore);
  private readonly login = inject(Login);
  protected readonly sessionConcealed = this.login.sensitiveViewConcealed;

  protected readonly renameOpen = signal(false);
  protected readonly renameDirty = signal(false);
  protected readonly addOwnersOpen = signal(false);
  protected readonly addOwnersDirty = signal(false);
  protected readonly detail = computed(() => this.store.activeDetail());
  protected readonly saving = computed(
    () => this.store.renameStatus() === 'submitting' || this.store.addOwnersStatus() === 'submitting',
  );

  protected readonly flatsSummaryKey = computed(() => {
    const count = this.store.ownersCount();
    const known = count > 0 && !this.store.registerConcealed();
    if (known) {
      return count === 1 ? 'communities.settings.flatsOne' : 'communities.settings.flatsMany';
    }
    if (this.login.showReverifyRetry() || this.store.ownersStatus() === 'error') {
      return 'communities.settings.flatsUnavailable';
    }
    return this.store.ownersStatus() === 'loaded' && !this.store.registerConcealed()
      ? 'communities.settings.flatsZero'
      : 'communities.settings.flatsLoading';
  });

  protected readonly page = connectCommunityPage({
    register: 'count',
    closeDialogs: () => this.closeDialogs(),
  });

  isSaving(): boolean {
    return this.saving();
  }

  isDirty(): boolean {
    return this.hasAddOwnersDraft() || (this.renameOpen() && this.store.canRename() && this.renameDirty());
  }

  hasAmbiguousRetry(): boolean {
    return this.addOwnersOpen() && this.store.canManageOwners() && this.store.hasAmbiguousAddOwnersRetry();
  }

  discardMessageKey(): string {
    if (!this.hasAddOwnersDraft()) {
      return 'communities.confirm.discardRenameMessage';
    }
    return this.store.hasAmbiguousAddOwnersRetry()
      ? 'communities.confirm.discardAddOwnersAmbiguousMessage'
      : 'communities.confirm.discardAddOwnersMessage';
  }

  clearUnsavedWork(): void {
    this.closeDialogs();
    this.store.clearRenameState();
    this.store.clearAddOwnersState();
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.isSaving() || this.isDirty()) {
      event.preventDefault();
    }
  }

  protected openAddOwners(): void {
    if (this.store.canManageOwners() && !this.saving()) {
      this.addOwnersDirty.set(false);
      this.addOwnersOpen.set(true);
    }
  }

  protected closeAddOwners(): void {
    this.addOwnersOpen.set(false);
    this.addOwnersDirty.set(false);
  }

  protected openRename(): void {
    if (this.store.canRename() && !this.saving()) {
      this.renameDirty.set(false);
      this.renameOpen.set(true);
    }
  }

  protected closeRename(): void {
    this.renameOpen.set(false);
    this.renameDirty.set(false);
  }

  private hasAddOwnersDraft(): boolean {
    return this.addOwnersOpen() && this.store.canManageOwners() && this.addOwnersDirty();
  }

  private closeDialogs(): void {
    this.closeAddOwners();
    this.closeRename();
  }
}
