import { ChangeDetectionStrategy, Component, computed, inject, signal, type OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { LucideChevronRight, LucidePlus, LucideSearch } from '@lucide/angular';
import {
  IbButtonDirective,
  IbEmptyStateComponent,
  IbErrorBannerComponent,
  IbTagComponent,
} from '@sankrav.society/ui';
import { normalizeCommunityId, normalizeNameKey, shortCommunityRef } from '../communities.errors';
import { CommunitiesStore } from '../communities.store';
import { CommunityRoleTagsComponent } from '../shared/community-role-tags.component';

interface CommunityRowView {
  readonly id: string;
  readonly name: string;
  readonly roles: readonly string[];
  readonly reference: string | null;
  readonly isCurrent: boolean;
}

@Component({
  selector: 'app-communities-list',
  standalone: true,
  imports: [
    RouterLink,
    TranslocoDirective,
    IbButtonDirective,
    IbEmptyStateComponent,
    IbErrorBannerComponent,
    IbTagComponent,
    CommunityRoleTagsComponent,
    LucideChevronRight,
    LucidePlus,
    LucideSearch,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './communities-list.component.html',
  styleUrl: './communities-list.component.scss',
})
export class CommunitiesListComponent implements OnInit {
  protected readonly store = inject(CommunitiesStore);
  protected readonly createState = { returnTo: '/app/communities' };
  protected readonly query = signal('');

  protected readonly rows = computed<readonly CommunityRowView[]>(() => {
    const duplicates = this.store.duplicateNames();
    const selectedId = this.store.selectedCommunityId();
    return this.store.items().map(item => ({
      id: item.id,
      name: item.name,
      roles: item.roles,
      reference: duplicates.has(normalizeNameKey(item.name)) ? shortCommunityRef(item.id) : null,
      isCurrent: selectedId !== null && normalizeCommunityId(item.id) === normalizeCommunityId(selectedId),
    }));
  });

  protected readonly filteredRows = computed<readonly CommunityRowView[]>(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) {
      return this.rows();
    }
    return this.rows().filter(
      row =>
        row.name.toLowerCase().includes(q) ||
        row.roles.some(role => role.toLowerCase().includes(q)) ||
        (row.reference?.toLowerCase().includes(q) ?? false),
    );
  });

  ngOnInit(): void {
    this.store.loadDetail(null);
    const reused =
      this.store.consumeSkipNextListRefresh() &&
      (this.store.listStatus() === 'loaded' || this.store.listStatus() === 'loading');
    if (!reused) {
      this.store.loadList();
    }
  }

  protected onSearchInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  protected retry(): void {
    this.store.loadList();
  }
}
