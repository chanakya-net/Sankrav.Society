import { inject } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { IbConfirmService } from '@sankrav.society/ui';
import { Login } from '../../core/login';

export interface HasUnsavedWork {
  isSaving(): boolean;
  isDirty(): boolean;
  discardMessageKey(): string;
  clearUnsavedWork?(): void;
}

export const confirmLeaveCommunityGuard: CanDeactivateFn<HasUnsavedWork> = async component => {
  const login = inject(Login);
  if (login.state() !== 'authenticated') {
    component.clearUnsavedWork?.();
    return true;
  }
  if (component.isSaving()) {
    return false;
  }
  if (!component.isDirty()) {
    return true;
  }
  const confirm = inject(IbConfirmService);
  const transloco = inject(TranslocoService);
  const confirmed = await confirm.confirm({
    title: transloco.translate('communities.confirm.discardTitle'),
    message: transloco.translate(component.discardMessageKey()),
    confirmLabel: transloco.translate('communities.confirm.discardConfirm'),
    cancelLabel: transloco.translate('communities.confirm.keepEditing'),
    tone: 'danger',
  });
  if (confirmed) {
    component.clearUnsavedWork?.();
  }
  return confirmed;
};
