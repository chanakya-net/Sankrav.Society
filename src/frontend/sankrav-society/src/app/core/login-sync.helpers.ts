const SESSION_TAG_PATTERN = /^[0-9A-Fa-f]{32}$/;

export function parseSessionTag(value: unknown): string | null {
  return typeof value === 'string' && SESSION_TAG_PATTERN.test(value) ? value : null;
}

export interface SessionBroadcastMessage {
  readonly kind: 'logout' | 'replaced';
  readonly tag: string | null;
}

export function normalizeSessionBroadcast(payload: unknown): SessionBroadcastMessage | null {
  if (!payload || typeof payload !== 'object' || !('kind' in payload)) {
    return null;
  }
  const { kind, tag } = payload as { readonly kind?: unknown; readonly tag?: unknown };
  if (kind !== 'logout' && kind !== 'replaced') {
    return null;
  }
  return { kind, tag: parseSessionTag(tag) };
}

export type ReplacementTarget = string | 'tagless' | null;

export interface CrossTabSyncState {
  readonly announcedTag: string | null;
  readonly unresolvedTarget: ReplacementTarget;
  readonly pendingTarget: ReplacementTarget;
  readonly coalescedExpectedTag: string | null;
  readonly retriedExpectedTag: string | null;
}

export const INITIAL_SYNC_STATE: CrossTabSyncState = {
  announcedTag: null,
  unresolvedTarget: null,
  pendingTarget: null,
  coalescedExpectedTag: null,
  retriedExpectedTag: null,
};

export function specificReplacementTag(target: ReplacementTarget): string | null {
  return target !== null && target !== 'tagless' ? target : null;
}

export function clearPendingSync(sync: CrossTabSyncState): CrossTabSyncState {
  return { ...sync, pendingTarget: null, coalescedExpectedTag: null };
}

export function settleAuthenticatedSync(
  sync: CrossTabSyncState,
  nextTag: string,
  complete: boolean,
  replaced: boolean,
): { readonly sync: CrossTabSyncState; readonly broadcastTag: string | null } {
  const shouldBroadcast = complete || (replaced && nextTag !== sync.announcedTag);
  return {
    sync: { ...INITIAL_SYNC_STATE, announcedTag: shouldBroadcast ? nextTag : sync.announcedTag },
    broadcastTag: shouldBroadcast ? nextTag : null,
  };
}

export function resumeSyncFromHidden(sync: CrossTabSyncState): CrossTabSyncState {
  return {
    ...sync,
    pendingTarget: sync.unresolvedTarget,
    coalescedExpectedTag: null,
    retriedExpectedTag: specificReplacementTag(sync.unresolvedTarget),
  };
}

export function consumeSyncExpectation(
  sync: CrossTabSyncState,
  receivedTag?: string,
): { readonly retry: boolean; readonly sync: CrossTabSyncState } {
  if (sync.coalescedExpectedTag === null || (receivedTag !== undefined && receivedTag === sync.coalescedExpectedTag)) {
    return { retry: false, sync };
  }
  return {
    retry: true,
    sync: { ...sync, retriedExpectedTag: sync.coalescedExpectedTag, coalescedExpectedTag: null },
  };
}

export function reduceBootstrapBroadcast(
  sync: CrossTabSyncState,
  payload: SessionBroadcastMessage,
): { readonly sync: CrossTabSyncState; readonly restart: boolean } {
  if (payload.kind !== 'replaced') {
    return {
      restart: true,
      sync: { ...sync, pendingTarget: null, coalescedExpectedTag: null, retriedExpectedTag: null },
    };
  }
  if (payload.tag === null) {
    return {
      restart: true,
      sync: { ...sync, announcedTag: null, pendingTarget: 'tagless', coalescedExpectedTag: null, retriedExpectedTag: null },
    };
  }
  const coalesce = sync.pendingTarget === 'tagless' || sync.pendingTarget === payload.tag;
  if (coalesce) {
    const canRetry = payload.tag !== sync.retriedExpectedTag;
    return {
      restart: false,
      sync: {
        ...sync,
        announcedTag: payload.tag,
        pendingTarget: payload.tag,
        coalescedExpectedTag: canRetry ? payload.tag : sync.coalescedExpectedTag,
      },
    };
  }
  return {
    restart: true,
    sync: {
      ...sync,
      announcedTag: payload.tag,
      pendingTarget: payload.tag,
      coalescedExpectedTag: null,
      retriedExpectedTag: payload.tag,
    },
  };
}

export function reduceReplacedBroadcast(
  sync: CrossTabSyncState,
  tag: string | null,
  verifyingVisible: boolean,
): { readonly sync: CrossTabSyncState; readonly coalesce: boolean } {
  if (tag === null) {
    return {
      coalesce: false,
      sync: {
        announcedTag: null,
        unresolvedTarget: 'tagless',
        pendingTarget: 'tagless',
        coalescedExpectedTag: null,
        retriedExpectedTag: null,
      },
    };
  }
  const coalesce = verifyingVisible && (sync.pendingTarget === 'tagless' || sync.pendingTarget === tag);
  if (coalesce) {
    const canRetry = tag !== sync.retriedExpectedTag;
    return {
      coalesce: true,
      sync: {
        ...sync,
        announcedTag: tag,
        unresolvedTarget: tag,
        pendingTarget: tag,
        coalescedExpectedTag: canRetry ? tag : sync.coalescedExpectedTag,
      },
    };
  }
  return {
    coalesce: false,
    sync: {
      announcedTag: tag,
      unresolvedTarget: tag,
      pendingTarget: tag,
      coalescedExpectedTag: null,
      retriedExpectedTag: tag,
    },
  };
}

export function reduceLogoutRevalidateBroadcast(
  sync: CrossTabSyncState,
  logoutTag: string | null,
  currentTag: string | null,
): CrossTabSyncState {
  const onlyStaleCurrent =
    logoutTag !== null &&
    logoutTag === currentTag &&
    sync.unresolvedTarget !== null &&
    sync.unresolvedTarget !== logoutTag;
  if (onlyStaleCurrent) {
    return {
      ...sync,
      pendingTarget: sync.unresolvedTarget,
      coalescedExpectedTag: null,
      retriedExpectedTag: specificReplacementTag(sync.unresolvedTarget),
    };
  }
  const nextTarget: ReplacementTarget = sync.unresolvedTarget !== null ? 'tagless' : null;
  return {
    announcedTag: null,
    unresolvedTarget: nextTarget,
    pendingTarget: nextTarget,
    coalescedExpectedTag: null,
    retriedExpectedTag: null,
  };
}

function classifyLogoutBroadcast(
  tag: string | null,
  currentTag: string | null,
  authenticated: boolean,
  unresolvedTarget: ReplacementTarget,
): 'ignore' | 'expire' | 'revalidate' {
  if (tag === null) {
    return authenticated ? 'revalidate' : 'ignore';
  }
  if (unresolvedTarget !== null) {
    return 'revalidate';
  }
  return currentTag !== null && tag === currentTag ? 'expire' : 'ignore';
}

export function classifySessionBroadcast(
  payload: unknown,
  currentTag: string | null,
  authenticated: boolean,
  verifyingFresh: boolean,
  unresolvedTarget: ReplacementTarget = null,
): 'ignore' | 'expire' | 'revalidate' | 'restartBootstrap' {
  const normalized = normalizeSessionBroadcast(payload);
  if (!normalized) {
    return 'ignore';
  }
  if (verifyingFresh) {
    return 'restartBootstrap';
  }
  if (normalized.kind === 'logout') {
    return classifyLogoutBroadcast(normalized.tag, currentTag, authenticated, unresolvedTarget);
  }
  return currentTag !== null && normalized.tag !== currentTag ? 'revalidate' : 'ignore';
}
