import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { FormSectionStylesComponent } from '@sankrav.society/ui/entry';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, FormSectionStylesComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {}
