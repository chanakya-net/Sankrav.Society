import { ChangeDetectionStrategy, Component, computed, inject, signal, type OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { IbButtonDirective, IbCardComponent } from '@sankrav.society/ui/entry';
import { Login } from '../core/login';

@Component({
  selector: 'app-sign-in',
  imports: [TranslocoDirective, IbCardComponent, IbButtonDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ib-card *transloco="let t" [title]="t('welcome')">
      <div class="grid gap-4 py-2">
        @if (alertKey(); as key) {
          <p role="alert">{{ t(key) }}</p>
        } @else {
          <p>{{ t('intro') }}</p>
        }
        <button ibButton variant="primary" size="lg" [disabled]="busy()" [loading]="busy()" (click)="start()">
          {{ t('signIn') }}
        </button>
      </div>
    </ib-card>
  `,
})
export class SignIn implements OnInit {
  protected readonly login = inject(Login);
  protected readonly busy = signal(true);
  protected readonly alertKey = computed(() => {
    const state = this.login.state();
    return state === 'failed' || state === 'unavailable' || state === 'expired' ? state : null;
  });
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  ngOnInit() {
    void this.initialize();
  }

  private async initialize() {
    const params = this.route.snapshot.queryParamMap;
    const complete = params.get('complete') === '1';
    const failed = params.has('error');
    if (complete) {
      this.prefetchCommunityEntry();
    }
    if (complete || failed) {
      await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
    }
    if (!complete && !failed && this.login.state() === 'expired') {
      this.busy.set(false);
      return;
    }
    if (await this.login.check(complete, failed)) {
      this.login.grantNextNavigation();
      try {
        await this.router.navigateByUrl('/app', { replaceUrl: true });
      } finally {
        this.login.consumeVerifiedNavigation();
      }
    }
    this.busy.set(false);
  }

  private prefetchCommunityEntry(): void {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } })
      .connection;
    if (connection?.saveData || connection?.effectiveType === 'slow-2g' || connection?.effectiveType === '2g') {
      return;
    }
    void import('./communities/communities.routes').catch(() => undefined);
    void import('./communities/entry/communities-entry.component').catch(() => undefined);
  }

  protected async start() {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    if (!(await this.login.start())) {
      this.busy.set(false);
    }
  }
}
