import {
  ChangeDetectionStrategy,
  Component,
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
import { CommunitiesStore } from '../communities.store';
import { CommunityNameFieldComponent } from '../shared/community-name-field.component';
import { normalizeCommunityName, validateCommunityName } from '../shared/community-name.validation';

@Component({
  selector: 'app-community-rename-dialog',
  standalone: true,
  imports: [
    TranslocoDirective,
    IbButtonDirective,
    IbDialogComponent,
    IbErrorBannerComponent,
    CommunityNameFieldComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './community-rename-dialog.component.html',
})
export class CommunityRenameDialogComponent implements OnInit, OnDestroy {
  readonly communityId = input.required<string>();
  readonly initialName = input.required<string>();
  readonly initialVersion = input.required<number>();

  readonly dirtyChange = output<boolean>();
  readonly closed = output<void>();

  protected readonly store = inject(CommunitiesStore);
  private readonly confirm = inject(IbConfirmService);
  private readonly transloco = inject(TranslocoService);

  protected readonly draftName = signal('');
  protected readonly submitted = signal(false);
  protected readonly touched = signal(false);
  private confirmOpen = false;
  private activeConfirmRequest: IbConfirmRequest | null = null;
  private destroyed = false;
  private readonly nameField = viewChild(CommunityNameFieldComponent);

  protected readonly conflict = computed(() => {
    const active = this.store.renameConflict();
    return active && active.communityId === this.communityId() ? active : null;
  });

  protected readonly saving = computed(() => this.store.renameStatus() === 'submitting');

  protected readonly baselineName = computed(() => this.conflict()?.latestName ?? this.initialName());
  protected readonly expectedVersion = computed(() => this.conflict()?.latestVersion ?? this.initialVersion());

  protected readonly validationError = computed(() => {
    if (!this.submitted() && !this.touched()) {
      return null;
    }
    return validateCommunityName(this.draftName());
  });

  protected readonly isDirty = computed(
    () => normalizeCommunityName(this.draftName()) !== normalizeCommunityName(this.baselineName()),
  );

  ngOnInit(): void {
    this.store.clearRenameState();
    this.draftName.set(this.initialName());
    this.dirtyChange.emit(false);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.activeConfirmRequest) {
      this.confirm.cancel(this.activeConfirmRequest);
      this.activeConfirmRequest = null;
    }
  }

  protected onNameChange(value: string): void {
    this.draftName.set(value);
    this.dirtyChange.emit(normalizeCommunityName(value) !== normalizeCommunityName(this.baselineName()));
  }

  protected markTouched(): void {
    this.touched.set(true);
  }

  protected useLatestName(): void {
    const latest = this.conflict()?.latestName;
    if (!latest) {
      return;
    }
    this.draftName.set(latest);
    this.dirtyChange.emit(false);
    this.nameField()?.focusInput();
  }

  protected submit(event?: Event): void {
    event?.preventDefault();
    if (this.saving()) {
      return;
    }
    this.submitted.set(true);
    const error = validateCommunityName(this.draftName());
    if (error) {
      this.nameField()?.focusInput();
      return;
    }
    const normalized = normalizeCommunityName(this.draftName());
    if (normalized === normalizeCommunityName(this.baselineName())) {
      this.finishClose();
      return;
    }
    this.store.renameCommunity({
      communityId: this.communityId(),
      name: normalized,
      version: this.expectedVersion(),
      onComplete: () => this.finishClose(),
    });
  }

  protected async requestCancel(): Promise<void> {
    if (this.saving() || this.confirmOpen) {
      return;
    }
    if (this.isDirty()) {
      const request: IbConfirmRequest = {
        title: this.transloco.translate('communities.confirm.discardTitle'),
        message: this.transloco.translate('communities.confirm.discardRenameMessage'),
        confirmLabel: this.transloco.translate('communities.confirm.discardConfirm'),
        cancelLabel: this.transloco.translate('communities.confirm.keepEditing'),
        tone: 'danger',
      };
      this.confirmOpen = true;
      this.activeConfirmRequest = request;
      let discard: boolean;
      try {
        discard = await this.confirm.confirm(request);
      } finally {
        if (this.activeConfirmRequest === request) {
          this.activeConfirmRequest = null;
        }
        this.confirmOpen = false;
      }
      if (!discard || this.destroyed) {
        return;
      }
    }
    this.finishClose();
  }

  private finishClose(): void {
    if (this.destroyed) {
      return;
    }
    this.store.clearRenameState();
    this.dirtyChange.emit(false);
    this.closed.emit();
  }
}
