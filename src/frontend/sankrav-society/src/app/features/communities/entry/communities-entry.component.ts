import { ChangeDetectionStrategy, Component, effect, inject, type OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { IbCardComponent, IbErrorBannerComponent } from '@sankrav.society/ui';
import { CommunitiesStore } from '../communities.store';

@Component({
  selector: 'app-communities-entry',
  standalone: true,
  imports: [TranslocoDirective, IbCardComponent, IbErrorBannerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ib-card *transloco="let t">
      @if (store.listStatus() === 'error') {
        <div class="grid gap-3 py-1">
          <h1 class="ib-panel__title" data-route-heading tabindex="-1">{{ t('communities.entry.heading') }}</h1>
          <ib-error-banner
            [message]="t(store.listError() ?? 'communities.errors.unavailable')"
            [retryLabel]="t('communities.entry.retry')"
            (retry)="retry()"
          />
        </div>
      } @else {
        <div class="flex items-center gap-3 py-4" role="status" aria-live="polite">
          <span class="ib-spinner" aria-hidden="true"></span>
          <span>{{ t('communities.entry.checking') }}</span>
        </div>
      }
    </ib-card>
  `,
})
export class CommunitiesEntryComponent implements OnInit {
  protected readonly store = inject(CommunitiesStore);
  private readonly router = inject(Router);
  private requestedEpoch: number | null = null;
  private redirectedEpoch: number | null = null;

  constructor() {
    effect(() => {
      const epoch = this.store.sessionEpoch();
      const status = this.store.listStatus();
      if (status === 'idle' && this.requestedEpoch !== epoch) {
        this.requestedEpoch = epoch;
        this.redirectedEpoch = null;
        this.store.loadList();
        return;
      }
      if (this.redirectedEpoch === epoch || status !== 'loaded') {
        return;
      }
      this.redirectedEpoch = epoch;
      const items = this.store.items();
      if (items.length === 0) {
        void this.router.navigate(['/app/communities/new'], { replaceUrl: true });
        return;
      }
      if (items.length === 1) {
        void this.router.navigate(['/app/communities', items[0].id], { replaceUrl: true });
        return;
      }
      this.store.markSkipNextListRefresh();
      void this.router.navigate(['/app/communities'], { replaceUrl: true });
    });
  }

  ngOnInit(): void {
    this.requestedEpoch = this.store.sessionEpoch();
    this.store.loadList();
  }

  protected retry(): void {
    this.requestedEpoch = this.store.sessionEpoch();
    this.store.loadList();
  }
}
