import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
  type OnInit,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { IbButtonDirective, IbDialogComponent, IbErrorBannerComponent } from '@sankrav.society/ui';
import { CommunitiesStore } from '../communities.store';
import { injectDiscardConfirmation } from '../shared/discard-confirmation';
import { parseMaintenance } from '../shared/maintenance-amount';
import { MaintenanceAmountFieldComponent } from '../shared/maintenance-amount-field.component';
import { SessionCheckNoticeComponent } from '../shared/session-check-notice.component';

@Component({
  selector: 'app-community-flat-maintenance-dialog',
  standalone: true,
  imports: [
    TranslocoDirective,
    IbButtonDirective,
    IbDialogComponent,
    IbErrorBannerComponent,
    MaintenanceAmountFieldComponent,
    SessionCheckNoticeComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './community-flat-maintenance-dialog.component.html',
})
export class CommunityFlatMaintenanceDialogComponent implements OnInit {
  readonly communityId = input.required<string>();
  readonly unitNumber = input.required<string>();
  readonly initialAmount = input.required<number | null>();

  readonly dirtyChange = output<boolean>();
  readonly closed = output<void>();

  protected readonly store = inject(CommunitiesStore);
  protected readonly concealed = this.store.registerConcealed;
  private readonly confirmDiscard = injectDiscardConfirmation('communities.confirm.discardMaintenanceMessage');
  private readonly field = viewChild(MaintenanceAmountFieldComponent);

  private readonly initialText = computed(() => this.initialAmount()?.toString() ?? '');
  protected readonly draft = linkedSignal(() => this.initialText());
  protected readonly submitted = signal(false);
  protected readonly saving = computed(() => this.store.maintenanceStatus() === 'submitting');
  protected readonly parsed = computed(() => parseMaintenance(this.draft()));
  protected readonly fieldError = computed(() => (this.submitted() ? this.parsed().errorKey : null));
  private readonly dirty = computed(() => this.draft().trim() !== this.initialText());

  ngOnInit(): void {
    this.store.clearMaintenanceState();
  }

  protected onDraftChange(value: string): void {
    this.draft.set(value);
    this.dirtyChange.emit(this.dirty());
  }

  protected submit(event: Event): void {
    event.preventDefault();
    if (this.saving()) {
      return;
    }
    this.submitted.set(true);
    const { amount, errorKey } = this.parsed();
    if (errorKey) {
      this.field()?.focusInput();
      return;
    }
    if (amount === this.initialAmount()) {
      this.finishClose();
      return;
    }
    this.store.setUnitMaintenance({
      communityId: this.communityId(),
      unitNumber: this.unitNumber(),
      amount,
      previousAmount: this.initialAmount(),
      onComplete: () => this.finishClose(),
    });
  }

  protected async requestCancel(): Promise<void> {
    if (this.saving() || (this.dirty() && !(await this.confirmDiscard()))) {
      return;
    }
    this.finishClose();
  }

  private finishClose(): void {
    this.store.clearMaintenanceState();
    this.closed.emit();
  }
}
