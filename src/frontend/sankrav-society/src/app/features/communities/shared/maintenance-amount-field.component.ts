import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  viewChild,
  type ElementRef,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';

@Component({
  selector: 'app-maintenance-amount-field',
  standalone: true,
  imports: [TranslocoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div *transloco="let t" class="ib-field">
      <label [for]="inputId()">{{ t('communities.maintenance.amountLabel') }}</label>
      <input
        #inputEl
        class="ib-input ib-num"
        type="text"
        inputmode="decimal"
        autocomplete="off"
        data-dialog-initial-focus
        [id]="inputId()"
        [value]="value()"
        [placeholder]="t('communities.maintenance.amountPlaceholder')"
        [disabled]="disabled()"
        [attr.aria-invalid]="errorKey() ? 'true' : null"
        [attr.aria-describedby]="describedBy()"
        (input)="onInput($event)"
      />
      <p class="ib-field__hint" [id]="inputId() + '-hint'">{{ t(hintKey()) }}</p>
      @if (errorKey(); as key) {
        <p class="ib-field__error" role="alert" [id]="inputId() + '-error'">{{ t(key) }}</p>
      }
    </div>
  `,
})
export class MaintenanceAmountFieldComponent {
  readonly inputId = input.required<string>();
  readonly value = input('');
  readonly hintKey = input.required<string>();
  readonly errorKey = input<string | null>(null);
  readonly disabled = input(false);

  readonly valueChange = output<string>();

  protected readonly describedBy = computed(() =>
    this.errorKey() ? `${this.inputId()}-error ${this.inputId()}-hint` : `${this.inputId()}-hint`,
  );

  private readonly inputEl = viewChild<ElementRef<HTMLInputElement>>('inputEl');

  focusInput(): void {
    this.inputEl()?.nativeElement.focus();
  }

  protected onInput(event: Event): void {
    this.valueChange.emit((event.target as HTMLInputElement).value);
  }
}
