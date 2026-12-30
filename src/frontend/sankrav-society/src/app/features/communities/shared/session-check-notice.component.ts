import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { IbErrorBannerComponent } from '@sankrav.society/ui';
import { Login } from '../../../core/login';
import { CommunitiesStore } from '../communities.store';

/** Stands in for resident details while `store.registerConcealed()`: first the session, then register access. */
@Component({
  selector: 'app-session-check-notice',
  standalone: true,
  imports: [TranslocoDirective, IbErrorBannerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      @if (login.showReverifyRetry()) {
        <ib-error-banner
          [message]="t('communities.errors.sessionReverify')"
          [retryLabel]="t('communities.actions.retry')"
          (retry)="retrySession()"
        />
      } @else if (!login.sensitiveViewConcealed() && store.ownersStatus() === 'error') {
        <ib-error-banner
          [message]="t(store.ownersError() ?? 'communities.errors.ownersLoadUnavailable')"
          [retryLabel]="t('communities.actions.retry')"
          (retry)="store.retryOwners()"
        />
      } @else {
        <div class="flex items-center gap-3 py-4" role="status" aria-live="polite">
          <span class="ib-spinner" aria-hidden="true"></span>
          <span>{{
            t(login.sensitiveViewConcealed() ? 'communities.errors.sessionVerifying' : 'communities.ownersRegister.loading')
          }}</span>
        </div>
      }
    </ng-container>
  `,
})
export class SessionCheckNoticeComponent {
  protected readonly login = inject(Login);
  protected readonly store = inject(CommunitiesStore);

  protected retrySession(): void {
    void this.login.revalidate();
  }
}
