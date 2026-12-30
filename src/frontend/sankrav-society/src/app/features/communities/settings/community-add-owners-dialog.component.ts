import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
  type OnDestroy,
  type OnInit,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  IbButtonDirective,
  IbConfirmService,
  IbDialogComponent,
  IbErrorBannerComponent,
  type IbConfirmRequest,
} from '@sankrav.society/ui';
import { Login } from '../../../core/login';
import type { OwnerFieldServerError } from '../communities.errors';
import { CommunitiesStore } from '../communities.store';
import {
  OwnerBatchEditorComponent,
  type OwnerFieldEvent,
} from '../shared/owner-batch-editor.component';
import {
  findFirstInvalidOwnerField,
  mapServerOwnerErrorsByRowId,
  ownerFieldKey,
  pruneClearedServerKeys,
  pruneTouchedOwnerFields,
  resolveVisibleOwnerErrors,
  type TouchedOwnerFields,
} from '../shared/owner-batch.helpers';
import {
  createOwnerDraftRow,
  hasAnyOwnerDraftData,
  validateOwnerBatch,
  type OwnerDraftRow,
  type OwnerRowErrors,
} from '../shared/owner-batch.validation';

@Component({
  selector: 'app-community-add-owners-dialog',
  standalone: true,
  imports: [
    TranslocoDirective,
    IbButtonDirective,
    IbDialogComponent,
    IbErrorBannerComponent,
    OwnerBatchEditorComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './community-add-owners-dialog.component.html',
})
export class CommunityAddOwnersDialogComponent implements OnInit, OnDestroy {
  readonly communityId = input.required<string>();
  readonly communityName = input.required<string>();

  readonly dirtyChange = output<boolean>();
  readonly closed = output<void>();

  protected readonly store = inject(CommunitiesStore);
  protected readonly login = inject(Login);
  private readonly confirm = inject(IbConfirmService);
  private readonly transloco = inject(TranslocoService);
  private readonly injector = inject(Injector);
  protected readonly concealed = computed(
    () => this.login.sensitiveViewConcealed() || this.store.ownersReverifyRequired(),
  );

  protected readonly rows = signal<readonly OwnerDraftRow[]>([createOwnerDraftRow()]);
  protected readonly submitted = signal(false);
  protected readonly touched = signal<TouchedOwnerFields>({});
  private readonly submittedRowIds = signal<readonly string[]>([]);
  private readonly clearedServerKeys = signal<ReadonlySet<string>>(new Set());
  private confirmOpen = false;
  private activeConfirmRequest: IbConfirmRequest | null = null;
  private destroyed = false;

  private readonly editor = viewChild(OwnerBatchEditorComponent);

  protected readonly validation = computed(() => validateOwnerBatch(this.rows()));

  protected readonly serverRowErrors = computed(() =>
    mapServerOwnerErrorsByRowId(
      this.store.addOwnersFieldErrors(),
      this.submittedRowIds(),
      this.clearedServerKeys(),
    ),
  );

  protected readonly visibleRowErrors = computed(() =>
    resolveVisibleOwnerErrors(
      this.rows(),
      this.validation().rowErrors,
      this.serverRowErrors(),
      this.touched(),
      this.submitted(),
    ),
  );

  protected readonly batchError = computed(() =>
    this.submitted() ? this.validation().batchError : null,
  );

  protected readonly saving = computed(() => this.store.addOwnersStatus() === 'submitting');

  protected readonly locked = computed(
    () => this.saving() || this.store.hasAmbiguousAddOwnersRetry(),
  );

  protected readonly isDirty = computed(() => hasAnyOwnerDraftData(this.rows()));

  protected readonly canSimpleRetryBanner = computed(() => {
    const errorKey = this.store.addOwnersError();
    if (!errorKey || this.store.hasAmbiguousAddOwnersRetry()) {
      return false;
    }
    return (
      errorKey !== 'communities.errors.ownersValidation' &&
      errorKey !== 'communities.errors.ownersUnitExists'
    );
  });

  ngOnInit(): void {
    this.store.clearAddOwnersState();
    this.dirtyChange.emit(false);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.activeConfirmRequest) {
      this.confirm.cancel(this.activeConfirmRequest);
      this.activeConfirmRequest = null;
    }
  }

  protected onRowsChange(nextRows: readonly OwnerDraftRow[]): void {
    this.rows.set(nextRows);
    this.touched.update(current => pruneTouchedOwnerFields(current, nextRows));
    this.clearedServerKeys.update(current => pruneClearedServerKeys(current, nextRows));
    this.dirtyChange.emit(hasAnyOwnerDraftData(nextRows));
  }

  protected onFieldTouched(event: OwnerFieldEvent): void {
    this.touched.update(current => ({
      ...current,
      [event.rowId]: { ...(current[event.rowId] ?? {}), [event.field]: true },
    }));
  }

  protected onFieldEdited(event: OwnerFieldEvent): void {
    if (!this.serverRowErrors()[event.rowId]?.[event.field]) {
      return;
    }
    const key = ownerFieldKey(event.rowId, event.field);
    if (!this.clearedServerKeys().has(key)) {
      this.clearedServerKeys.update(current => new Set([...current, key]));
    }
  }

  protected submit(event?: Event): void {
    event?.preventDefault();
    if (this.locked()) {
      return;
    }
    this.submitted.set(true);
    const result = this.validation();
    if (!result.normalizedOwners) {
      this.focusFirstInvalid(result.rowErrors);
      return;
    }
    this.submittedRowIds.set(result.submittedRowIds);
    this.clearedServerKeys.set(new Set());
    this.store.addOwners({
      communityId: this.communityId(),
      owners: result.normalizedOwners,
      onComplete: () => this.finishClose(),
      onError: errors => this.handleServerErrors(errors),
    });
  }

  protected retrySession(): void {
    void this.login.revalidate();
  }

  protected retryOwners(): void {
    this.store.loadOwners({
      communityId: this.communityId(),
      query: this.store.ownersQuery(),
      reverify: true,
    });
  }

  protected retryPending(): void {
    if (this.saving()) {
      return;
    }
    this.store.retryPendingAddOwners();
  }

  private canProceedAfterConfirm(confirmed: boolean, epoch: number): boolean {
    return confirmed && !this.destroyed && this.login.sessionEpoch() === epoch;
  }

  protected async startFresh(): Promise<void> {
    if (this.saving() || this.confirmOpen) {
      return;
    }
    const epoch = this.login.sessionEpoch();
    if (this.store.hasAmbiguousAddOwnersRetry()) {
      const confirmed = await this.confirmAbandonAmbiguous();
      if (!this.canProceedAfterConfirm(confirmed, epoch)) {
        return;
      }
    }
    this.store.dismissPendingAddOwners();
  }

  protected async requestCancel(): Promise<void> {
    if (this.saving() || this.confirmOpen) {
      return;
    }
    const epoch = this.login.sessionEpoch();
    if (this.store.hasAmbiguousAddOwnersRetry()) {
      const confirmed = await this.confirmAbandonAmbiguous();
      if (this.canProceedAfterConfirm(confirmed, epoch)) {
        this.finishClose();
      }
      return;
    }
    if (this.isDirty()) {
      const discard = await this.openConfirm({
        title: this.transloco.translate('communities.confirm.discardTitle'),
        message: this.transloco.translate('communities.confirm.discardAddOwnersMessage'),
        confirmLabel: this.transloco.translate('communities.confirm.discardConfirm'),
        cancelLabel: this.transloco.translate('communities.confirm.keepEditing'),
        tone: 'danger',
      });
      if (!this.canProceedAfterConfirm(discard, epoch)) {
        return;
      }
    }
    this.finishClose();
  }

  private confirmAbandonAmbiguous(): Promise<boolean> {
    return this.openConfirm({
      title: this.transloco.translate('communities.confirm.discardTitle'),
      message: this.transloco.translate('communities.confirm.discardAddOwnersAmbiguousMessage'),
      confirmLabel: this.transloco.translate('communities.confirm.abandonConfirm'),
      cancelLabel: this.transloco.translate('communities.confirm.keepAndRetry'),
      tone: 'danger',
    });
  }

  private async openConfirm(request: IbConfirmRequest): Promise<boolean> {
    this.confirmOpen = true;
    this.activeConfirmRequest = request;
    try {
      return await this.confirm.confirm(request);
    } finally {
      if (this.activeConfirmRequest === request) {
        this.activeConfirmRequest = null;
      }
      this.confirmOpen = false;
    }
  }

  private handleServerErrors(errors: readonly OwnerFieldServerError[]): void {
    if (errors.length === 0) {
      return;
    }
    afterNextRender(() => this.focusFirstInvalid(this.visibleRowErrors()), {
      injector: this.injector,
    });
  }

  private focusFirstInvalid(errorsByRow: Readonly<Record<string, OwnerRowErrors>>): void {
    const first = findFirstInvalidOwnerField(this.rows(), errorsByRow);
    if (first) {
      this.editor()?.focusField(first.rowId, first.field);
      return;
    }
    this.editor()?.focusFirstUnit();
  }

  private finishClose(): void {
    if (this.destroyed) {
      return;
    }
    this.store.clearAddOwnersState();
    this.dirtyChange.emit(false);
    this.closed.emit();
  }
}
