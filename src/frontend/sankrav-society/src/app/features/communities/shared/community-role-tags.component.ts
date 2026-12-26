import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';

interface RoleView {
  readonly role: string;
  readonly isAdmin: boolean;
  readonly translationKey: string | null;
}

const KNOWN_ROLES = new Set(['Administrator', 'Owner', 'Renter']);

@Component({
  selector: 'app-community-role-tags',
  standalone: true,
  imports: [TranslocoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .role-meta__item {
      color: var(--ib-ink-2);
    }

    .role-meta__item--admin {
      color: var(--ib-primary-ink);
      font-weight: 600;
    }

    .role-meta__sep {
      color: var(--ib-border-strong);
      user-select: none;
    }
  `,
  template: `
    <div
      *transloco="let t"
      class="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium"
      [attr.aria-label]="ariaLabel() || null"
    >
      @for (item of views(); track item.role; let last = $last) {
        <span class="role-meta__item" [class.role-meta__item--admin]="item.isAdmin">
          {{ item.translationKey ? t(item.translationKey) : item.role }}
        </span>
        @if (!last || reference()) {
          <span class="role-meta__sep" aria-hidden="true">·</span>
        }
      }
      @if (reference(); as ref) {
        <span class="role-meta__item ib-num">{{ t('communities.list.reference', { ref }) }}</span>
      }
    </div>
  `,
})
export class CommunityRoleTagsComponent {
  readonly roles = input.required<readonly string[]>();
  readonly ariaLabel = input('');
  readonly reference = input<string | null>(null);

  protected readonly views = computed<readonly RoleView[]>(() =>
    this.roles().map(role => ({
      role,
      isAdmin: role === 'Administrator',
      translationKey: KNOWN_ROLES.has(role) ? `communities.roles.${role}` : null,
    })),
  );
}
