import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { IbTagComponent, type IbTagTone } from '@sankrav.society/ui';

interface RoleTagView {
  readonly role: string;
  readonly tone: IbTagTone;
  readonly translationKey: string | null;
}

const KNOWN_ROLES: Readonly<Record<string, IbTagTone>> = {
  Administrator: 'primary',
  Owner: 'info',
  Renter: 'neutral',
};

@Component({
  selector: 'app-community-role-tags',
  standalone: true,
  imports: [TranslocoDirective, IbTagComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div *transloco="let t" class="flex flex-wrap items-center gap-1.5" [attr.aria-label]="ariaLabel() || null">
      @for (item of views(); track item.role) {
        <ib-tag [tone]="item.tone">
          {{ item.translationKey ? t(item.translationKey) : item.role }}
        </ib-tag>
      }
    </div>
  `,
})
export class CommunityRoleTagsComponent {
  readonly roles = input.required<readonly string[]>();
  readonly ariaLabel = input('');

  protected readonly views = computed<readonly RoleTagView[]>(() =>
    this.roles().map(role => {
      const tone = KNOWN_ROLES[role];
      return {
        role,
        tone: tone ?? 'neutral',
        translationKey: tone ? `communities.roles.${role}` : null,
      };
    }),
  );
}
