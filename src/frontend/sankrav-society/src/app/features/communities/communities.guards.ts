import { inject } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { IbConfirmService } from '@sankrav.society/ui';
import { Login } from '../../core/login';

export interface HasUnsavedWork {
  isSaving(): boolean;
  isDirty(): boolean;
  hasAmbiguousRetry?(): boolean;
  discardMessageKey(): string;
  clearUnsavedWork?(): void;
}

export const confirmLeaveCommunityGuard: CanDeactivateFn<HasUnsavedWork> = async component => {
  const login = inject(Login);
  if (login.state() !== 'authenticated' || login.isBypassingLeaveGuard()) {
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
  const ambiguous = component.hasAmbiguousRetry?.() === true;
  const epoch = login.sessionEpoch();
  const confirmed = await confirm.confirm({
    title: transloco.translate('communities.confirm.discardTitle'),
    message: transloco.translate(component.discardMessageKey()),
    confirmLabel: transloco.translate(
      ambiguous ? 'communities.confirm.abandonConfirm' : 'communities.confirm.discardConfirm',
    ),
    cancelLabel: transloco.translate(
      ambiguous ? 'communities.confirm.keepAndRetry' : 'communities.confirm.keepEditing',
    ),
    tone: 'danger',
  });
  if (login.sessionEpoch() !== epoch) {
    return false;
  }
  if (confirmed) {
    component.clearUnsavedWork?.();
  }
  return confirmed;
};
