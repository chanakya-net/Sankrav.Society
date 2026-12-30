import type { CommunityOwnerRecord } from '@sankrav.society/api';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { LucidePencil, LucideSearch, LucideUserPlus } from '@lucide/angular';
import { IbButtonDirective, IbErrorBannerComponent, IbTagComponent } from '@sankrav.society/ui';
import { Subject, distinctUntilChanged, map, of, switchMap, timer } from 'rxjs';
import { isKeptFlat, type MaintenanceReview, type RequestStatus } from '../communities.store.model';
import { formatMaintenance } from '../shared/maintenance-amount';

export const MAX_OWNER_SEARCH_LENGTH = 120;

export interface DisplayOwnerRow extends CommunityOwnerRecord {
  readonly formattedMobile: string;
  readonly formattedMaintenance: string | null;
  readonly kept: boolean;
}

export function formatOwnerMobile(mobile: string): string {
  const match = /^\+91(\d{5})(\d{5})$/.exec(mobile);
  return match ? `+91 ${match[1]} ${match[2]}` : mobile;
}

@Component({
  selector: 'app-community-owners-register',
  standalone: true,
  imports: [
    RouterLink,
    TranslocoDirective,
    IbButtonDirective,
    IbErrorBannerComponent,
    IbTagComponent,
    LucidePencil,
    LucideSearch,
    LucideUserPlus,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './community-owners-register.component.html',
  styleUrl: './community-owners-register.component.scss',
})
export class CommunityOwnersRegisterComponent {
  readonly communityId = input.required<string>();
  readonly initialQuery = input('');
  readonly owners = input.required<readonly CommunityOwnerRecord[]>();
  readonly totalCount = input.required<number>();
  readonly filteredCount = input.required<number>();
  readonly hasMore = input(false);
  readonly loadingMore = input(false);
  readonly status = input.required<RequestStatus>();
  readonly errorKey = input<string | null>(null);
  readonly saving = input(false);
  readonly review = input<MaintenanceReview | null>(null);

  readonly retry = output<void>();
  readonly searchChange = output<string>();
  readonly loadMore = output<void>();
  readonly fillMaintenance = output<void>();
  readonly editMaintenance = output<CommunityOwnerRecord>();
  readonly viewKept = output<void>();
  readonly dismissKept = output<void>();

  protected readonly maxSearchLength = MAX_OWNER_SEARCH_LENGTH;
  private readonly searchInput$ = new Subject<string>();

  protected readonly query = linkedSignal({
    source: this.communityId,
    computation: () => this.initialQuery(),
  });

  protected readonly keptCount = computed(() => this.review()?.keptCount ?? 0);
  /** Editing every listed flat can empty the list while flats beyond it are still counted. */
  protected readonly hasKeptList = computed(() => (this.review()?.kept.length ?? 0) > 0);

  protected readonly displayRows = computed<readonly DisplayOwnerRow[]>(() =>
    this.owners().map(owner => ({
      ...owner,
      formattedMobile: formatOwnerMobile(owner.mobile),
      formattedMaintenance:
        owner.monthlyMaintenance === null ? null : formatMaintenance(owner.monthlyMaintenance),
      kept: isKeptFlat(this.review(), owner),
    })),
  );

  protected readonly remainingCount = computed(() =>
    Math.max(0, this.filteredCount() - this.owners().length),
  );

  protected readonly showToolbar = computed(
    () => this.totalCount() > 1 || this.query().trim().length > 0,
  );

  protected readonly showInitialLoading = computed(
    () => this.status() === 'loading' && this.totalCount() === 0 && this.query().trim().length === 0,
  );

  protected readonly showInitialError = computed(
    () => this.status() === 'error' && this.totalCount() === 0 && this.owners().length === 0,
  );

  protected readonly showEmpty = computed(
    () => this.totalCount() === 0 && this.query().trim().length === 0,
  );

  protected readonly showNoMatches = computed(
    () => this.status() === 'loaded' && this.displayRows().length === 0,
  );

  protected readonly showLoadMore = computed(
    () => this.status() === 'loaded' && this.hasMore(),
  );

  constructor() {
    this.searchInput$
      .pipe(
        switchMap(term => (term.length === 0 ? of('') : timer(200).pipe(map(() => term)))),
        distinctUntilChanged(),
        takeUntilDestroyed(),
      )
      .subscribe(term => this.searchChange.emit(term));
  }

  protected onSearchInput(event: Event): void {
    const raw = (event.target as HTMLInputElement).value.slice(0, MAX_OWNER_SEARCH_LENGTH);
    this.query.set(raw);
    this.searchInput$.next(raw.trim());
  }
}
