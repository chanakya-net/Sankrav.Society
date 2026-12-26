import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  viewChild,
  type ElementRef,
  type OnDestroy,
  type OnInit,
} from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { LucideCheck } from '@lucide/angular';
import { IbButtonDirective, IbErrorBannerComponent } from '@sankrav.society/ui';
import type { CreateFieldName } from '../communities.errors';
import type { HasUnsavedWork } from '../communities.guards';
import { CommunitiesStore } from '../communities.store';
import { CommunityNameFieldComponent } from '../shared/community-name-field.component';
import {
  normalizeCreateCommunityForm,
  validateCreateCommunityForm,
  type CreateCommunityFormValue,
} from './community-create.validation';
import { INDIAN_STATE_CODES } from './indian-states';

const FIELD_ORDER: readonly CreateFieldName[] = [
  'name',
  'address',
  'stateCode',
  'pinCode',
  'contactPhone',
  'contactEmail',
];

@Component({
  selector: 'app-community-create',
  standalone: true,
  imports: [
    TranslocoDirective,
    IbButtonDirective,
    IbErrorBannerComponent,
    CommunityNameFieldComponent,
    LucideCheck,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
  templateUrl: './community-create.component.html',
  styleUrl: './community-create.component.scss',
})
export class CommunityCreateComponent implements OnInit, OnDestroy, HasUnsavedWork {
  protected readonly store = inject(CommunitiesStore);
  private readonly router = inject(Router);

  protected readonly stateCodes = INDIAN_STATE_CODES;
  protected readonly name = signal('');
  protected readonly address = signal('');
  protected readonly stateCode = signal('');
  protected readonly pinCode = signal('');
  protected readonly contactPhone = signal('');
  protected readonly contactEmail = signal('');
  protected readonly submitted = signal(false);
  protected readonly touched = signal<Readonly<Partial<Record<CreateFieldName, boolean>>>>({});
  private readonly returnTo = signal<string | null>(null);

  private readonly nameField = viewChild(CommunityNameFieldComponent);
  private readonly addressEl = viewChild<ElementRef<HTMLTextAreaElement>>('addressEl');
  private readonly stateEl = viewChild<ElementRef<HTMLSelectElement>>('stateEl');
  private readonly pinEl = viewChild<ElementRef<HTMLInputElement>>('pinEl');
  private readonly phoneEl = viewChild<ElementRef<HTMLInputElement>>('phoneEl');
  private readonly emailEl = viewChild<ElementRef<HTMLInputElement>>('emailEl');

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
    const showAll = this.submitted();
    const touchedMap = this.touched();
    const visible: Partial<Record<CreateFieldName, string>> = {};
    for (const field of FIELD_ORDER) {
      if (showAll || touchedMap[field]) {
        visible[field] = client[field] ?? server[field];
      } else if (server[field]) {
        visible[field] = server[field];
      }
    }
    return visible;
  });

  protected readonly saving = computed(
    () => this.store.createStatus() === 'submitting' || this.store.createStatus() === 'reconciling',
  );

  protected readonly dirty = computed(
    () =>
      this.name().length > 0 ||
      this.address().length > 0 ||
      this.stateCode().length > 0 ||
      this.pinCode().length > 0 ||
      this.contactPhone().length > 0 ||
      this.contactEmail().length > 0,
  );

  protected readonly showCancel = computed(() => this.returnTo() !== null || this.store.count() > 0);

  protected readonly previewContact = computed(() =>
    [this.contactPhone().trim(), this.contactEmail().trim()].filter(Boolean).join(' · '),
  );

  ngOnInit(): void {
    const navState = history.state as { returnTo?: unknown } | null;
    if (typeof navState?.returnTo === 'string' && navState.returnTo.startsWith('/app')) {
      this.returnTo.set(navState.returnTo);
    }
    this.store.clearCreateState();
    this.store.ensureListLoaded();
  }

  ngOnDestroy(): void {
    this.clearUnsavedWork();
  }

  isSaving(): boolean {
    return this.saving();
  }

  isDirty(): boolean {
    return this.dirty() && !this.store.needsCreateReconcileRetry() && this.store.createStatus() !== 'reconciling';
  }

  discardMessageKey(): string {
    return 'communities.confirm.discardCreateMessage';
  }

  clearUnsavedWork(): void {
    this.clearFormDraft();
    this.store.clearCreateState();
  }

  private clearFormDraft(): void {
    this.name.set('');
    this.address.set('');
    this.stateCode.set('');
    this.pinCode.set('');
    this.contactPhone.set('');
    this.contactEmail.set('');
    this.submitted.set(false);
    this.touched.set({});
  }

  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.isSaving() || this.isDirty()) {
      event.preventDefault();
    }
  }

  protected updateField(field: CreateFieldName, value: string): void {
    switch (field) {
      case 'name':
        this.name.set(value);
        break;
      case 'address':
        this.address.set(value);
        break;
      case 'stateCode':
        this.stateCode.set(value);
        break;
      case 'pinCode':
        this.pinCode.set(value);
        break;
      case 'contactPhone':
        this.contactPhone.set(value);
        break;
      case 'contactEmail':
        this.contactEmail.set(value);
        break;
    }
  }

  protected markTouched(field: CreateFieldName): void {
    this.touched.update(current => ({ ...current, [field]: true }));
  }

  protected onTextInput(field: Exclude<CreateFieldName, 'name'>, event: Event): void {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    this.updateField(field, target.value);
  }

  protected submit(event?: Event): void {
    event?.preventDefault();
    if (this.saving()) {
      return;
    }
    this.submitted.set(true);
    const normalized = normalizeCreateCommunityForm(this.formValue());
    if (!normalized) {
      this.focusFirstInvalid();
      return;
    }
    this.store.createCommunity({
      fields: normalized,
      onCreated: () => this.clearFormDraft(),
    });
  }

  protected retryError(): void {
    this.submit();
  }

  protected cancel(): void {
    if (this.saving()) {
      return;
    }
    const target = this.returnTo() ?? '/app/communities';
    void this.router.navigateByUrl(target);
  }

  private focusFirstInvalid(): void {
    const errors = this.clientErrors();
    const first = FIELD_ORDER.find(field => Boolean(errors[field]));
    switch (first) {
      case 'name':
        this.nameField()?.focusInput();
        break;
      case 'address':
        this.addressEl()?.nativeElement.focus();
        break;
      case 'stateCode':
        this.stateEl()?.nativeElement.focus();
        break;
      case 'pinCode':
        this.pinEl()?.nativeElement.focus();
        break;
      case 'contactPhone':
        this.phoneEl()?.nativeElement.focus();
        break;
      case 'contactEmail':
        this.emailEl()?.nativeElement.focus();
        break;
    }
  }
}
