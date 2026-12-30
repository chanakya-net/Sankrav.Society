import { DestroyRef, inject } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { IbConfirmService, type IbConfirmRequest } from '@sankrav.society/ui';

/** Call in an injection context. The returned function resolves true only while its owner is still on screen. */
export function injectDiscardConfirmation(messageKey: string): () => Promise<boolean> {
  const confirm = inject(IbConfirmService);
  const transloco = inject(TranslocoService);
  let active: IbConfirmRequest | null = null;
  let destroyed = false;
  inject(DestroyRef).onDestroy(() => {
    destroyed = true;
    if (active) {
      confirm.cancel(active);
    }
  });
  return async () => {
    if (active) {
      return false;
    }
    active = {
      title: transloco.translate('communities.confirm.discardTitle'),
      message: transloco.translate(messageKey),
      confirmLabel: transloco.translate('communities.confirm.discardConfirm'),
      cancelLabel: transloco.translate('communities.confirm.keepEditing'),
      tone: 'danger',
    };
    try {
      return (await confirm.confirm(active)) && !destroyed;
    } finally {
      active = null;
    }
  };
}
