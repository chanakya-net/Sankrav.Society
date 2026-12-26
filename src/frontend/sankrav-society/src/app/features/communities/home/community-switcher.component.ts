import { CdkConnectedOverlay, CdkOverlayOrigin, type ConnectedPosition } from '@angular/cdk/overlay';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
  viewChild,
  viewChildren,
  type ElementRef,
} from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  LucideBuilding2,
  LucideCheck,
  LucideChevronDown,
  LucideLayoutGrid,
  LucidePlus,
} from '@lucide/angular';
import { IbButtonDirective } from '@sankrav.society/ui';
import { normalizeCommunityId, normalizeNameKey, shortCommunityRef } from '../communities.errors';
import { CommunitiesStore } from '../communities.store';

interface SwitcherItemView {
  readonly id: string;
  readonly name: string;
  readonly roles: readonly string[];
  readonly reference: string | null;
  readonly isCurrent: boolean;
}

const OVERLAY_POSITIONS: ConnectedPosition[] = [
  { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 6 },
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 6 },
  { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -6 },
];

@Component({
  selector: 'app-community-switcher',
  standalone: true,
  imports: [
    CdkOverlayOrigin,
    CdkConnectedOverlay,
    TranslocoDirective,
    IbButtonDirective,
    LucideBuilding2,
    LucideCheck,
    LucideChevronDown,
    LucideLayoutGrid,
    LucidePlus,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './community-switcher.component.html',
  styleUrl: './community-switcher.component.scss',
})
export class CommunitySwitcherComponent {
  readonly currentId = input.required<string>();
  readonly currentName = input.required<string>();
  readonly disabled = input(false);

  protected readonly store = inject(CommunitiesStore);
  private readonly router = inject(Router);

  protected readonly open = signal(false);
  protected readonly positions = OVERLAY_POSITIONS;

  private readonly triggerEl = viewChild<ElementRef<HTMLButtonElement>>('triggerEl');
  private readonly menuItems = viewChildren<ElementRef<HTMLButtonElement>>('menuItem');

  protected readonly items = computed<readonly SwitcherItemView[]>(() => {
    const duplicates = this.store.duplicateNames();
    const current = normalizeCommunityId(this.currentId());
    return this.store.items().map(item => ({
      id: item.id,
      name: item.name,
      roles: item.roles,
      reference: duplicates.has(normalizeNameKey(item.name)) ? shortCommunityRef(item.id) : null,
      isCurrent: normalizeCommunityId(item.id) === current,
    }));
  });

  protected toggle(): void {
    if (this.disabled()) {
      return;
    }
    if (this.open()) {
      this.close(true);
      return;
    }
    this.open.set(true);
    this.store.ensureListLoaded();
    setTimeout(() => {
      this.menuItems()[0]?.nativeElement.focus();
    }, 0);
  }

  protected close(restoreFocus = false): void {
    if (!this.open()) {
      return;
    }
    this.open.set(false);
    if (restoreFocus) {
      this.triggerEl()?.nativeElement.focus();
    }
  }

  protected onMenuKeydown(event: KeyboardEvent): void {
    const items = this.menuItems().map(ref => ref.nativeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close(true);
      return;
    }
    if (event.key === 'Tab') {
      this.close(false);
      return;
    }
    if (items.length === 0) {
      return;
    }
    const index = items.indexOf(event.target as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(index + 1 + items.length) % items.length].focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(index - 1 + items.length) % items.length].focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0].focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1].focus();
    }
  }

  protected selectCommunity(id: string): void {
    this.close(false);
    if (normalizeCommunityId(id) === normalizeCommunityId(this.currentId())) {
      return;
    }
    void this.router.navigate(['/app/communities', id]);
  }

  protected openAllCommunities(): void {
    this.close(false);
    void this.router.navigate(['/app/communities']);
  }

  protected openAddApartment(): void {
    this.close(false);
    void this.router.navigate(['/app/communities/new'], {
      state: { returnTo: `/app/communities/${this.currentId()}` },
    });
  }

  protected retryList(): void {
    this.store.loadList();
  }
}
