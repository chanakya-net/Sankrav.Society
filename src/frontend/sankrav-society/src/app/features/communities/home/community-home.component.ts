import type { CommunityOwnerRecord } from '@sankrav.society/api';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { IbErrorBannerComponent } from '@sankrav.society/ui';
import type { HasUnsavedWork } from '../communities.guards';
import { CommunitiesStore } from '../communities.store';
import { connectCommunityPage } from '../shared/community-page';
import { CommunityRoleTagsComponent } from '../shared/community-role-tags.component';
import { SessionCheckNoticeComponent } from '../shared/session-check-notice.component';
import {
  CommunityFillMaintenanceDialogComponent,
  type FillMaintenanceView,
} from './community-fill-maintenance-dialog.component';
import { CommunityFlatMaintenanceDialogComponent } from './community-flat-maintenance-dialog.component';
import { CommunityOwnersRegisterComponent } from './community-owners-register.component';

@Component({
  selector: 'app-community-home',
  standalone: true,
  imports: [
    TranslocoDirective,
    IbErrorBannerComponent,
    CommunityRoleTagsComponent,
    CommunityFillMaintenanceDialogComponent,
    CommunityFlatMaintenanceDialogComponent,
    CommunityOwnersRegisterComponent,
    SessionCheckNoticeComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
  templateUrl: './community-home.component.html',
  styleUrl: './community-home.component.scss',
})
export class CommunityHomeComponent implements HasUnsavedWork {
  protected readonly store = inject(CommunitiesStore);

  protected readonly fillMaintenanceView = signal<FillMaintenanceView | null>(null);
  protected readonly flatToEdit = signal<CommunityOwnerRecord | null>(null);
  protected readonly maintenanceDirty = signal(false);
  protected readonly detail = computed(() => this.store.activeDetail());
  protected readonly showMemberNote = computed(
    () => !this.store.canManageOwners() && this.store.accessSuspendedForId() === null,
  );

  protected readonly page = connectCommunityPage({
    register: 'rows',
    closeDialogs: () => this.closeMaintenance(),
  });

  isSaving(): boolean {
    return this.store.maintenanceStatus() === 'submitting';
  }

  isDirty(): boolean {
    return this.store.canManageOwners() && this.maintenanceDirty();
  }

  discardMessageKey(): string {
    return 'communities.confirm.discardMaintenanceMessage';
  }

  clearUnsavedWork(): void {
    this.closeMaintenance();
    this.store.clearMaintenanceState();
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.isSaving() || this.isDirty()) {
      event.preventDefault();
    }
  }

  protected openFillMaintenance(view: FillMaintenanceView): void {
    if (this.store.canManageOwners() && !this.isSaving()) {
      this.fillMaintenanceView.set(view);
    }
  }

  protected openFlatMaintenance(flat: CommunityOwnerRecord): void {
    if (this.store.canManageOwners() && !this.isSaving()) {
      this.flatToEdit.set(flat);
    }
  }

  protected closeMaintenance(): void {
    this.fillMaintenanceView.set(null);
    this.flatToEdit.set(null);
    this.maintenanceDirty.set(false);
  }

  protected onOwnersSearch(query: string): void {
    this.store.searchOwners(query);
  }

  protected onLoadMoreOwners(): void {
    this.store.loadMoreOwners();
  }
}
