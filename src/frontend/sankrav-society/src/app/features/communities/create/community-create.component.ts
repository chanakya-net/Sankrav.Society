import {
  ChangeDetectionStrategy, Component, Injector, afterNextRender, computed, inject, signal, viewChild,
  type ElementRef, type OnDestroy, type OnInit,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { LucideArrowLeft, LucideArrowRight, LucideCheck } from '@lucide/angular';
import {
  IbButtonDirective, IbConfirmService, IbDialogComponent, IbErrorBannerComponent, type IbConfirmRequest,
} from '@sankrav.society/ui';
import { skip } from 'rxjs';
import { Login } from '../../../core/login';
import type { CreateFieldName } from '../communities.errors';
import type { HasUnsavedWork } from '../communities.guards';
import { CommunitiesStore } from '../communities.store';
import type { CreateErrorFeedback } from '../communities.store.model';
import { CommunityNameFieldComponent } from '../shared/community-name-field.component';
import { OwnerBatchEditorComponent, type OwnerFieldEvent } from '../shared/owner-batch-editor.component';
import {
  findFirstInvalidOwnerField, mapServerOwnerErrorsByRowId, ownerFieldKey,
  pruneClearedServerKeys, pruneTouchedOwnerFields, resolveVisibleOwnerErrors, type TouchedOwnerFields,
} from '../shared/owner-batch.helpers';
import {
  createOwnerDraftRow, hasAnyOwnerDraftData, isOwnerRowEmpty, validateOwnerBatch,
  type OwnerDraftRow, type OwnerRowErrors,
} from '../shared/owner-batch.validation';
import {
  normalizeCreateCommunityForm, validateCreateCommunityForm, type CreateCommunityFormValue,
} from './community-create.validation';
import { INDIAN_STATE_CODES } from './indian-states';

const FIELD_ORDER: readonly CreateFieldName[] = [
  'name', 'address', 'stateCode', 'pinCode', 'contactPhone', 'contactEmail',
];

@Component({
  selector: 'app-community-create',
  standalone: true,
  imports: [
    TranslocoDirective, IbButtonDirective, IbDialogComponent, IbErrorBannerComponent,
    CommunityNameFieldComponent, OwnerBatchEditorComponent, LucideArrowLeft, LucideArrowRight, LucideCheck,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'onBeforeUnload($event)' },
  templateUrl: './community-create.component.html',
  styleUrl: './community-create.component.scss',
})
export class CommunityCreateComponent implements OnInit, OnDestroy, HasUnsavedWork {
  protected readonly store = inject(CommunitiesStore);
  protected readonly login = inject(Login);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly confirm = inject(IbConfirmService);
  private readonly transloco = inject(TranslocoService);
  private confirmOpen = false;
  private activeConfirmRequest: IbConfirmRequest | null = null;
  private destroyed = false;

  protected readonly stateCodes = INDIAN_STATE_CODES;
  protected readonly step = signal<1 | 2>(1);
  protected readonly skipOwnersDialogOpen = signal(false);

  protected readonly name = signal('');
  protected readonly address = signal('');
  protected readonly stateCode = signal('');
  protected readonly pinCode = signal('');
  protected readonly contactPhone = signal('');
  protected readonly contactEmail = signal('');
  protected readonly step1Submitted = signal(false);
  protected readonly touched = signal<Readonly<Partial<Record<CreateFieldName, boolean>>>>({});

  protected readonly ownerRows = signal<readonly OwnerDraftRow[]>([createOwnerDraftRow()]);
  protected readonly ownersSubmitted = signal(false);
  protected readonly ownerTouched = signal<TouchedOwnerFields>({});
  private readonly submittedOwnerRowIds = signal<readonly string[]>([]);
  private readonly clearedOwnerServerKeys = signal<ReadonlySet<string>>(new Set());

  private readonly returnTo = signal<string | null>(null);

  private readonly nameField = viewChild(CommunityNameFieldComponent);
  private readonly addressEl = viewChild<ElementRef<HTMLTextAreaElement>>('addressEl');
  private readonly stateEl = viewChild<ElementRef<HTMLSelectElement>>('stateEl');
  private readonly pinEl = viewChild<ElementRef<HTMLInputElement>>('pinEl');
  private readonly phoneEl = viewChild<ElementRef<HTMLInputElement>>('phoneEl');
  private readonly emailEl = viewChild<ElementRef<HTMLInputElement>>('emailEl');
  private readonly ownerEditor = viewChild(OwnerBatchEditorComponent);

  protected readonly formValue = computed<CreateCommunityFormValue>(() => ({
    name: this.name(),
    address: this.address(),
    stateCode: this.stateCode(),
    pinCode: this.pinCode(),
    contactPhone: this.contactPhone(),
    contactEmail: this.contactEmail(),
  }));

  protected readonly clientErrors = computed(() => validateCreateCommunityForm(this.formValue()));

  protected readonly fieldErrors = computed(() => {
    const client = this.clientErrors();
    const server = this.store.createFieldErrors();
    const showAll = this.step1Submitted();
    const touchedMap = this.touched();
    const visible: Partial<Record<CreateFieldName, string>> = {};
    for (const field of FIELD_ORDER) {
      visible[field] = showAll || touchedMap[field] ? (client[field] ?? server[field]) : server[field];
    }
    return visible;
  });

  protected readonly hasEnteredOwners = computed(() => hasAnyOwnerDraftData(this.ownerRows()));
  protected readonly filledOwnerCount = computed(() => this.ownerRows().filter(row => !isOwnerRowEmpty(row)).length);
  protected readonly ownerValidation = computed(() => validateOwnerBatch(this.ownerRows()));
  protected readonly serverOwnerErrors = computed(() =>
    mapServerOwnerErrorsByRowId(this.store.createOwnerErrors(), this.submittedOwnerRowIds(), this.clearedOwnerServerKeys()),
  );
  protected readonly visibleOwnerErrors = computed(() =>
    resolveVisibleOwnerErrors(
      this.ownerRows(), this.ownerValidation().rowErrors, this.serverOwnerErrors(), this.ownerTouched(), this.ownersSubmitted(),
    ),
  );
  protected readonly ownerBatchError = computed(() => (this.ownersSubmitted() ? this.ownerValidation().batchError : null));
  protected readonly saving = computed(() => this.store.createStatus() === 'submitting' || this.store.createStatus() === 'reconciling');

  protected readonly submissionLocked = computed(
    () =>
      this.saving() || this.login.sensitiveViewConcealed() ||
      this.store.needsCreateReconcileRetry() || this.store.hasAmbiguousCreateRetry(),
  );

  protected readonly savingWithOwners = computed(() => (this.store.pendingCreate()?.ownersCount ?? 0) > 0);

  protected readonly dirty = computed(
    () =>
      this.name().length > 0 || this.address().length > 0 || this.stateCode().length > 0 ||
      this.pinCode().length > 0 || this.contactPhone().length > 0 ||
      this.contactEmail().length > 0 || this.hasEnteredOwners(),
  );

  protected readonly showCancel = computed(() => this.returnTo() !== null || this.store.count() > 0);

  protected readonly previewContact = computed(() =>
    [this.contactPhone().trim(), this.contactEmail().trim()].filter(Boolean).join(' · '),
  );

  protected readonly canSimpleRetryBanner = computed(() => {
    const errorKey = this.store.createError();
    if (!errorKey || this.store.needsCreateReconcileRetry() || this.store.hasAmbiguousCreateRetry()) {
      return false;
    }
    return (
      errorKey !== 'communities.errors.createValidation' &&
      errorKey !== 'communities.errors.ownersValidation' &&
      errorKey !== 'communities.errors.ownersUnitExists'
    );
  });

  constructor() {
    toObservable(this.login.sessionEpoch)
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => this.clearFormDraft());
  }

  ngOnInit(): void {
    const navState = history.state as { returnTo?: unknown } | null;
    if (typeof navState?.returnTo === 'string' && navState.returnTo.startsWith('/app')) {
      this.returnTo.set(navState.returnTo);
    }
    this.store.clearCreateState();
    this.store.ensureListLoaded();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.activeConfirmRequest) {
      this.confirm.cancel(this.activeConfirmRequest);
      this.activeConfirmRequest = null;
    }
    this.clearUnsavedWork();
  }

  isSaving(): boolean {
    return this.saving();
  }

  isDirty(): boolean {
    return this.dirty() && !this.store.needsCreateReconcileRetry() && this.store.createStatus() !== 'reconciling';
  }

  hasAmbiguousRetry(): boolean {
    return this.store.hasAmbiguousCreateRetry();
  }

  discardMessageKey(): string {
    return this.store.hasAmbiguousCreateRetry()
      ? 'communities.confirm.discardCreateAmbiguousMessage'
      : 'communities.confirm.discardCreateMessage';
  }

  clearUnsavedWork(): void {
    this.clearFormDraft();
    this.store.clearCreateState();
  }

  private clearFormDraft(): void {
    this.step.set(1);
    this.skipOwnersDialogOpen.set(false);
    for (const setter of Object.values(this.fieldSetters)) {
      setter('');
    }
    this.step1Submitted.set(false);
    this.touched.set({});
    this.ownerRows.set([createOwnerDraftRow()]);
    this.ownersSubmitted.set(false);
    this.ownerTouched.set({});
    this.submittedOwnerRowIds.set([]);
    this.clearedOwnerServerKeys.set(new Set());
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.isSaving() || this.isDirty()) {
      event.preventDefault();
    }
  }

  private readonly fieldSetters: Readonly<Record<CreateFieldName, (next: string) => void>> = {
    name: next => this.name.set(next),
    address: next => this.address.set(next),
    stateCode: next => this.stateCode.set(next),
    pinCode: next => this.pinCode.set(next),
    contactPhone: next => this.contactPhone.set(next),
    contactEmail: next => this.contactEmail.set(next),
  };

  protected updateField(field: CreateFieldName, value: string): void {
    this.fieldSetters[field](value);
  }

  protected markTouched(field: CreateFieldName): void {
    this.touched.update(current => ({ ...current, [field]: true }));
  }

  protected onTextInput(field: Exclude<CreateFieldName, 'name'>, event: Event): void {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    this.updateField(field, target.value);
  }

  protected goToStep2(event?: Event): void {
    event?.preventDefault();
    if (this.submissionLocked()) {
      return;
    }
    this.step1Submitted.set(true);
    const normalized = normalizeCreateCommunityForm(this.formValue());
    if (!normalized) {
      this.focusFirstStep1Invalid();
      return;
    }
    this.skipOwnersDialogOpen.set(false);
    this.step.set(2);
    afterNextRender(() => this.ownerEditor()?.focusFirstUnit(), { injector: this.injector });
  }

  protected requestFinish(): void {
    if (this.submissionLocked() || this.hasEnteredOwners()) {
      return;
    }
    this.step1Submitted.set(true);
    const normalized = normalizeCreateCommunityForm(this.formValue());
    if (!normalized) {
      this.focusFirstStep1Invalid();
      return;
    }
    this.skipOwnersDialogOpen.set(true);
  }

  protected closeSkipOwnersDialog(): void {
    this.skipOwnersDialogOpen.set(false);
  }

  protected continueToOwnersFromDialog(): void {
    this.skipOwnersDialogOpen.set(false);
    this.step.set(2);
    afterNextRender(() => this.ownerEditor()?.focusFirstUnit(), { injector: this.injector });
  }

  protected confirmAddLater(): void {
    this.skipOwnersDialogOpen.set(false);
    this.submitCommunityOnly();
  }

  protected goBackToStep1(): void {
    if (this.submissionLocked()) {
      return;
    }
    this.step.set(1);
    afterNextRender(() => this.nameField()?.focusInput(), { injector: this.injector });
  }

  protected onOwnerRowsChange(rows: readonly OwnerDraftRow[]): void {
    this.ownerRows.set(rows);
    this.ownerTouched.update(current => pruneTouchedOwnerFields(current, rows));
    this.clearedOwnerServerKeys.update(current => pruneClearedServerKeys(current, rows));
  }

  protected onOwnerFieldTouched(event: OwnerFieldEvent): void {
    this.ownerTouched.update(current => ({
      ...current,
      [event.rowId]: { ...(current[event.rowId] ?? {}), [event.field]: true },
    }));
  }

  protected onOwnerFieldEdited(event: OwnerFieldEvent): void {
    if (!this.serverOwnerErrors()[event.rowId]?.[event.field]) {
      return;
    }
    const key = ownerFieldKey(event.rowId, event.field);
    if (!this.clearedOwnerServerKeys().has(key)) {
      this.clearedOwnerServerKeys.update(current => new Set([...current, key]));
    }
  }

  protected submitWithOwners(event?: Event): void {
    event?.preventDefault();
    if (this.saving()) {
      return;
    }
    if (this.store.needsCreateReconcileRetry()) {
      this.store.retryPendingCreate();
      return;
    }
    if (this.store.hasAmbiguousCreateRetry()) {
      return;
    }
    this.step1Submitted.set(true);
    this.ownersSubmitted.set(true);
    const normalizedStep1 = normalizeCreateCommunityForm(this.formValue());
    if (!normalizedStep1) {
      this.step.set(1);
      afterNextRender(() => this.focusFirstStep1Invalid(), { injector: this.injector });
      return;
    }
    const batch = this.ownerValidation();
    if (!batch.normalizedOwners) {
      this.focusFirstOwnerInvalid(batch.rowErrors);
      return;
    }
    this.submittedOwnerRowIds.set(batch.submittedRowIds);
    this.clearedOwnerServerKeys.set(new Set());
    this.store.createCommunity({
      fields: { ...normalizedStep1, owners: batch.normalizedOwners },
      onCreated: () => this.clearFormDraft(),
      onError: feedback => this.handleServerCreateError(feedback),
    });
  }

  protected retryPendingSubmission(): void {
    if (this.saving()) {
      return;
    }
    this.store.retryPendingCreate();
  }

  protected async startFreshSubmission(): Promise<void> {
    if (this.saving() || this.confirmOpen) {
      return;
    }
    const epoch = this.login.sessionEpoch();
    if (this.store.hasAmbiguousCreateRetry()) {
      const request: IbConfirmRequest = {
        title: this.transloco.translate('communities.confirm.discardTitle'),
        message: this.transloco.translate('communities.confirm.discardCreateAmbiguousMessage'),
        confirmLabel: this.transloco.translate('communities.confirm.abandonConfirm'),
        cancelLabel: this.transloco.translate('communities.confirm.keepAndRetry'),
        tone: 'danger',
      };
      this.confirmOpen = true;
      this.activeConfirmRequest = request;
      let confirmed: boolean;
      try {
        confirmed = await this.confirm.confirm(request);
      } finally {
        if (this.activeConfirmRequest === request) {
          this.activeConfirmRequest = null;
        }
        this.confirmOpen = false;
      }
      if (!confirmed || this.destroyed || this.login.sessionEpoch() !== epoch) {
        return;
      }
    }
    this.store.dismissPendingCreate();
  }

  protected retryError(): void {
    if (this.store.needsCreateReconcileRetry() || this.store.hasAmbiguousCreateRetry()) {
      this.store.retryPendingCreate();
      return;
    }
    if (this.step() === 2 || this.hasEnteredOwners()) {
      if (this.step() === 1) {
        this.step1Submitted.set(true);
        if (!normalizeCreateCommunityForm(this.formValue())) {
          this.focusFirstStep1Invalid();
          return;
        }
        this.step.set(2);
      }
      this.submitWithOwners();
      return;
    }
    this.submitCommunityOnly();
  }

  protected retrySession(): void {
    void this.login.revalidate();
  }

  protected cancel(): void {
    if (this.saving()) {
      return;
    }
    const target = this.returnTo() ?? '/app/communities';
    void this.router.navigateByUrl(target);
  }

  private submitCommunityOnly(): void {
    if (this.saving() || this.store.hasAmbiguousCreateRetry() || this.hasEnteredOwners()) {
      return;
    }
    this.step1Submitted.set(true);
    const normalized = normalizeCreateCommunityForm(this.formValue());
    if (!normalized) {
      this.focusFirstStep1Invalid();
      return;
    }
    this.submittedOwnerRowIds.set([]);
    this.clearedOwnerServerKeys.set(new Set());
    this.store.createCommunity({
      fields: normalized,
      onCreated: () => this.clearFormDraft(),
      onError: feedback => this.handleServerCreateError(feedback),
    });
  }

  private handleServerCreateError(feedback: CreateErrorFeedback): void {
    if (feedback.hasStep1FieldErrors) {
      this.step.set(1);
      afterNextRender(() => this.focusFirstStep1Invalid(this.store.createFieldErrors()), {
        injector: this.injector,
      });
      return;
    }
    if (feedback.ownerErrors.length > 0 && this.step() === 2) {
      afterNextRender(() => this.focusFirstOwnerInvalid(this.visibleOwnerErrors()), {
        injector: this.injector,
      });
    }
  }

  private focusFirstOwnerInvalid(errorsByRow: Readonly<Record<string, OwnerRowErrors>>): void {
    const first = findFirstInvalidOwnerField(this.ownerRows(), errorsByRow);
    if (first) {
      this.ownerEditor()?.focusField(first.rowId, first.field);
      return;
    }
    this.ownerEditor()?.focusFirstUnit();
  }

  private focusFirstStep1Invalid(
    errors: Readonly<Partial<Record<CreateFieldName, string>>> = this.clientErrors(),
  ): void {
    const first = FIELD_ORDER.find(field => Boolean(errors[field]));
    if (!first) {
      return;
    }
    if (first === 'name') {
      this.nameField()?.focusInput();
      return;
    }
    const refs = {
      address: this.addressEl(),
      stateCode: this.stateEl(),
      pinCode: this.pinEl(),
      contactPhone: this.phoneEl(),
      contactEmail: this.emailEl(),
    };
    refs[first]?.nativeElement.focus();
  }
}
