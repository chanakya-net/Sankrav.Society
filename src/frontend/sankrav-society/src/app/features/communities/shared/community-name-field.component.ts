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
import { COMMUNITY_NAME_MAX_LENGTH } from './community-name.validation';

@Component({
  selector: 'app-community-name-field',
  standalone: true,
  imports: [TranslocoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div *transloco="let t" class="ib-field">
      <label [for]="inputId()">
        {{ t('communities.create.nameLabel') }}
        <span class="ib-required" aria-hidden="true"></span>
      </label>
      <input
        #inputEl
        class="ib-input"
        type="text"
        autocomplete="organization"
        [id]="inputId()"
        [value]="value()"
        [placeholder]="t('communities.create.namePlaceholder')"
        [disabled]="disabled()"
        [attr.maxlength]="maxLength"
        [attr.required]="true"
        [attr.aria-required]="'true'"
        [attr.aria-invalid]="errorKey() ? 'true' : null"
        [attr.aria-describedby]="errorId()"
        [attr.data-dialog-initial-focus]="dialogInitialFocus() ? '' : null"
        (input)="onInput($event)"
        (blur)="blurred.emit()"
      />
      @if (errorKey(); as key) {
        <p class="ib-field__error" role="alert" [id]="inputId() + '-error'">{{ t(key) }}</p>
      }
    </div>
  `,
})
export class CommunityNameFieldComponent {
  readonly inputId = input('community-name');
  readonly value = input('');
  readonly errorKey = input<string | null>(null);
  readonly disabled = input(false);
  readonly dialogInitialFocus = input(false);

  readonly valueChange = output<string>();
  readonly blurred = output<void>();

  protected readonly maxLength = COMMUNITY_NAME_MAX_LENGTH;
  protected readonly errorId = computed(() => (this.errorKey() ? `${this.inputId()}-error` : null));

  private readonly inputEl = viewChild<ElementRef<HTMLInputElement>>('inputEl');

  focusInput(): void {
    this.inputEl()?.nativeElement.focus();
  }

  protected onInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.valueChange.emit(target.value);
  }
}
