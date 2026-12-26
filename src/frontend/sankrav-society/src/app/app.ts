import { FormSectionStylesComponent, IbCardComponent, IbThemeToggleComponent } from '@sankrav.society/ui/entry';
import { IbThemeService } from '@sankrav.society/ui/theme';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, TranslocoDirective, FormSectionStylesComponent, IbCardComponent, IbThemeToggleComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly theme = inject(IbThemeService);
}
