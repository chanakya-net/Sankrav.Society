import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { IbButtonDirective, IbCardComponent } from '@sankrav.society/ui';
import { Login } from '../core/login';

@Component({
  selector: 'app-signed-in',
  imports: [TranslocoDirective, IbCardComponent, IbButtonDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ib-card *transloco="let t" [title]="t('signedIn')">
      <div class="grid gap-4 py-2">
        @if (login.state() === 'logoutFailed') {
          <p role="alert">{{ t('logoutFailed') }}</p>
        }
        <button ibButton variant="outline" [disabled]="busy()" [loading]="busy()" (click)="logout()">{{ t('signOut') }}</button>
      </div>
    </ib-card>
  `,
})
export class SignedIn {
  protected readonly login = inject(Login);
  protected readonly busy = signal(false);

  protected async logout() {
    this.busy.set(true);
    await this.login.logout();
    this.busy.set(false);
  }
}
