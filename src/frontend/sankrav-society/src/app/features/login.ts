import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { IbButtonDirective, IbCardComponent } from '@sankrav.society/ui';
import { Login } from '../core/login';

@Component({
  selector: 'app-sign-in',
  imports: [TranslocoDirective, IbCardComponent, IbButtonDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ib-card *transloco="let t" [title]="t('welcome')">
      <div class="grid gap-4 py-2">
        @if (login.state() === 'failed' || login.state() === 'unavailable') {
          <p role="alert">{{ t(login.state()) }}</p>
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
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  ngOnInit() {
    void this.initialize();
  }

  private async initialize() {
    const params = this.route.snapshot.queryParamMap;
    const complete = params.get('complete') === '1';
    const failed = params.has('error');
    if (complete || failed) {
      await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
    }
    if (await this.login.check(complete, failed)) {
      await this.router.navigateByUrl('/app', { replaceUrl: true });
    }
    this.busy.set(false);
  }

  protected async start() {
    if (this.busy()) return;
    this.busy.set(true);
    if (!await this.login.start()) this.busy.set(false);
  }
}
