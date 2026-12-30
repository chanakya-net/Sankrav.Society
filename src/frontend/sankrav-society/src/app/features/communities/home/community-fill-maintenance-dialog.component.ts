import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
  type ElementRef,
  type OnInit,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { IbButtonDirective, IbDialogComponent, IbErrorBannerComponent } from '@sankrav.society/ui';
import { CommunitiesStore } from '../communities.store';
import { injectDiscardConfirmation } from '../shared/discard-confirmation';
import { formatMaintenance, parseMaintenance } from '../shared/maintenance-amount';
import { MaintenanceAmountFieldComponent } from '../shared/maintenance-amount-field.component';
import { SessionCheckNoticeComponent } from '../shared/session-check-notice.component';

export type FillMaintenanceView = 'form' | 'review';

@Component({
  selector: 'app-community-fill-maintenance-dialog',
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
  templateUrl: './community-fill-maintenance-dialog.component.html',
  styleUrl: './community-fill-maintenance-dialog.component.scss',
})
export class CommunityFillMaintenanceDialogComponent implements OnInit {
  readonly communityId = input.required<string>();
  readonly initialView = input.required<FillMaintenanceView>();

  readonly dirtyChange = output<boolean>();
  readonly closed = output<void>();

  protected readonly store = inject(CommunitiesStore);
  protected readonly concealed = this.store.registerConcealed;
  private readonly injector = inject(Injector);
  private readonly confirmDiscard = injectDiscardConfirmation('communities.confirm.discardMaintenanceMessage');
  private readonly field = viewChild(MaintenanceAmountFieldComponent);
  private readonly doneButton = viewChild<ElementRef<HTMLButtonElement>>('doneButton');

  protected readonly view = linkedSignal(() => this.initialView());
  protected readonly draft = signal('');
  protected readonly submitted = signal(false);
  protected readonly saving = computed(() => this.store.maintenanceStatus() === 'submitting');
  protected readonly parsed = computed(() => {
    const parsed = parseMaintenance(this.draft());
    return parsed.amount === null && parsed.errorKey === null
      ? { amount: null, errorKey: 'communities.validation.maintenanceRequired' }
      : parsed;
  });
  protected readonly fieldError = computed(() => (this.submitted() ? this.parsed().errorKey : null));

  protected readonly filledCount = computed(() => this.store.maintenanceReview()?.filledCount ?? 0);
  protected readonly filledKey = computed(() => {
    const count = this.filledCount();
    if (count === 0) {
      return 'communities.maintenance.filledNone';
    }
    return count === 1 ? 'communities.maintenance.filledOne' : 'communities.maintenance.filledMany';
  });
  protected readonly keptRows = computed(() =>
    (this.store.maintenanceReview()?.kept ?? []).map(row => ({
      unitNumber: row.unitNumber,
      amount: formatMaintenance(row.amount),
    })),
  );

  protected readonly unlistedCount = computed(
    () => (this.store.maintenanceReview()?.keptCount ?? 0) - this.keptRows().length,
  );

  ngOnInit(): void {
    this.store.clearMaintenanceState();
  }

  protected onDraftChange(value: string): void {
    this.draft.set(value);
    this.dirtyChange.emit(value.trim().length > 0);
  }

  protected submit(event: Event): void {
    event.preventDefault();
    if (this.saving()) {
      return;
    }
    this.submitted.set(true);
    const { amount } = this.parsed();
    if (amount === null) {
      this.field()?.focusInput();
      return;
    }
    this.store.fillMaintenance({
      communityId: this.communityId(),
      amount,
      onComplete: () => this.showReview(),
    });
  }

  protected async requestCancel(): Promise<void> {
    const dirty = this.view() === 'form' && this.draft().trim().length > 0;
    if (this.saving() || (dirty && !(await this.confirmDiscard()))) {
      return;
    }
    this.finishClose();
  }

  protected finishClose(): void {
    if (this.store.maintenanceReview()?.keptCount === 0) {
      this.store.dismissMaintenanceReview();
    }
    this.store.clearMaintenanceState();
    this.closed.emit();
  }

  private showReview(): void {
    this.view.set('review');
    this.dirtyChange.emit(false);
    afterNextRender(() => this.doneButton()?.nativeElement.focus(), { injector: this.injector });
  }
}
