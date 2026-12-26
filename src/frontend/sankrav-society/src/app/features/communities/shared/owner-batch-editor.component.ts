import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  model,
  output,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { LucidePlus, LucideTrash2 } from '@lucide/angular';
import { IbButtonDirective } from '@sankrav.society/ui';
import {
  MAX_OWNERS_PER_BATCH,
  createOwnerDraftRow,
  isOwnerRowEmpty,
  type OwnerDraftRow,
  type OwnerFieldName,
  type OwnerRowErrors,
} from './owner-batch.validation';

interface OwnerRowViewModel {
  readonly row: OwnerDraftRow;
  readonly index: number;
  readonly displayIndex: number;
  readonly hasError: boolean;
  readonly canRemove: boolean;
  readonly errors: OwnerRowErrors;
  readonly ids: Readonly<Record<OwnerFieldName, string>>;
  readonly errorIds: Readonly<Record<OwnerFieldName, string>>;
}

export interface OwnerFieldEvent {
  readonly rowId: string;
  readonly field: OwnerFieldName;
}

@Component({
  selector: 'app-owner-batch-editor',
  standalone: true,
  imports: [TranslocoDirective, IbButtonDirective, LucidePlus, LucideTrash2],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './owner-batch-editor.component.html',
  styleUrl: './owner-batch-editor.component.scss',
})
export class OwnerBatchEditorComponent {
  readonly rows = model.required<readonly OwnerDraftRow[]>();
  readonly rowErrors = input<Readonly<Record<string, OwnerRowErrors>>>({});
  readonly batchError = input<string | null>(null);
  readonly disabled = input(false);
  readonly idPrefix = input('owners');
  readonly initialFocusFirst = input(false);

  readonly fieldTouched = output<OwnerFieldEvent>();
  readonly fieldEdited = output<OwnerFieldEvent>();

  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);

  protected readonly maxRows = MAX_OWNERS_PER_BATCH;

  protected readonly filledCount = computed(
    () => this.rows().filter(row => !isOwnerRowEmpty(row)).length,
  );

  protected readonly atMaxRows = computed(() => this.rows().length >= MAX_OWNERS_PER_BATCH);

  protected readonly rowViews = computed<readonly OwnerRowViewModel[]>(() => {
    const list = this.rows();
    const errorsMap = this.rowErrors();
    const prefix = this.idPrefix();
    const multipleRows = list.length > 1;
    return list.map((row, index) => {
      const errors = errorsMap[row.id] ?? {};
      const hasError = Object.keys(errors).length > 0;
      return {
        row,
        index,
        displayIndex: index + 1,
        hasError,
        canRemove: multipleRows || !isOwnerRowEmpty(row),
        errors,
        ids: {
          unitNumber: `${prefix}-${row.id}-unitNumber`,
          ownerName: `${prefix}-${row.id}-ownerName`,
          mobile: `${prefix}-${row.id}-mobile`,
          email: `${prefix}-${row.id}-email`,
        },
        errorIds: {
          unitNumber: `${prefix}-${row.id}-unitNumber-error`,
          ownerName: `${prefix}-${row.id}-ownerName-error`,
          mobile: `${prefix}-${row.id}-mobile-error`,
          email: `${prefix}-${row.id}-email-error`,
        },
      };
    });
  });

  focusField(rowId: string, field: OwnerFieldName): void {
    const element = this.document.getElementById(`${this.idPrefix()}-${rowId}-${field}`);
    if (element instanceof HTMLElement) {
      element.focus();
      element.scrollIntoView?.({ block: 'nearest' });
    }
  }

  focusFirstUnit(): void {
    const first = this.rows()[0];
    if (first) {
      this.focusField(first.id, 'unitNumber');
    }
  }

  protected onInput(rowId: string, field: OwnerFieldName, event: Event): void {
    const target = event.target as HTMLInputElement;
    const value = target.value;
    this.rows.update(list => list.map(row => (row.id === rowId ? { ...row, [field]: value } : row)));
    this.fieldEdited.emit({ rowId, field });
  }

  protected onBlur(rowId: string, field: OwnerFieldName): void {
    this.fieldTouched.emit({ rowId, field });
  }

  protected addRow(): void {
    if (this.disabled() || this.atMaxRows()) {
      return;
    }
    const added = createOwnerDraftRow();
    this.rows.update(list => [...list, added]);
    this.scheduleFocus(added.id, 'unitNumber');
  }

  protected removeRow(rowId: string): void {
    if (this.disabled()) {
      return;
    }
    const list = this.rows();
    const index = list.findIndex(row => row.id === rowId);
    if (index === -1) {
      return;
    }
    if (list.length === 1) {
      if (isOwnerRowEmpty(list[0])) {
        return;
      }
      const replacement = createOwnerDraftRow();
      this.rows.set([replacement]);
      this.scheduleFocus(replacement.id, 'unitNumber');
      return;
    }
    const nextRows = list.filter(row => row.id !== rowId);
    const focusTarget = nextRows[Math.min(index, nextRows.length - 1)];
    this.rows.set(nextRows);
    if (focusTarget) {
      this.scheduleFocus(focusTarget.id, 'unitNumber');
    }
  }

  private scheduleFocus(rowId: string, field: OwnerFieldName): void {
    afterNextRender(() => this.focusField(rowId, field), { injector: this.injector });
  }
}
