import type {
  CommunityDetail,
  CommunityOwnerInput,
  CommunityOwnerRecord,
  CommunitySummary,
  CreateCommunityRequest,
  MaintenanceFillResult,
} from '@sankrav.society/api';
import type { CreateFieldName, OwnerFieldServerError } from './communities.errors';

export type RequestStatus = 'idle' | 'loading' | 'loaded' | 'error';

export interface LoadOwnersRequest {
  readonly communityId: string;
  readonly query?: string;
  readonly after?: string | null;
  readonly append?: boolean;
  readonly reverify?: boolean;
}

export type CommunityNotice =
  | { readonly kind: 'accessChanged' }
  | { readonly kind: 'permissionsChanged' }
  | { readonly kind: 'created'; readonly name: string; readonly ownersCount: number }
  | { readonly kind: 'ownersAdded'; readonly name: string; readonly count: number }
  | { readonly kind: 'renamed'; readonly name: string }
  | { readonly kind: 'maintenanceSaved'; readonly unitNumber: string }
  | null;

export interface RenameConflict {
  readonly communityId: string;
  readonly latestName: string;
  readonly latestVersion: number;
  readonly attemptedName: string;
}

export type CreateCommunityFields = Omit<CreateCommunityRequest, 'requestId'>;

export interface PendingCreateAttempt {
  readonly requestId: string;
  readonly payloadFingerprint: string;
  readonly payload: CreateCommunityFields;
  readonly createdCommunityId: string | null;
  readonly createdCommunityName: string | null;
  readonly ownersCount: number;
  readonly ambiguous: boolean;
  readonly onCreated?: () => void;
}

export interface PendingAddOwnersAttempt {
  readonly communityId: string;
  readonly requestId: string;
  readonly payloadFingerprint: string;
  readonly owners: readonly CommunityOwnerInput[];
  readonly ambiguous: boolean;
  readonly onComplete?: () => void;
}

export interface CreateErrorFeedback {
  readonly hasStep1FieldErrors: boolean;
  readonly ownerErrors: readonly OwnerFieldServerError[];
}

export interface CreateCommunitySubmission {
  readonly fields: CreateCommunityFields;
  readonly onCreated?: () => void;
  readonly onError?: (feedback: CreateErrorFeedback) => void;
}

export interface AddOwnersPayload {
  readonly communityId: string;
  readonly owners: readonly CommunityOwnerInput[];
  readonly onComplete?: () => void;
  readonly onError?: (ownerErrors: readonly OwnerFieldServerError[]) => void;
}

export interface RenameCommunityPayload {
  readonly communityId: string;
  readonly name: string;
  readonly version: number;
  readonly onComplete?: () => void;
}

export interface FillMaintenancePayload {
  readonly communityId: string;
  readonly amount: number;
  readonly onComplete?: () => void;
}

export interface SetUnitMaintenancePayload {
  readonly communityId: string;
  readonly unitNumber: string;
  readonly amount: number | null;
  /** The amount shown when editing began. The row itself may have left the loaded pages by the time of saving. */
  readonly previousAmount: number | null;
  readonly onComplete?: () => void;
}

/** The last fill, kept until dismissed so the flats it did not overwrite can be found. */
export interface MaintenanceReview extends MaintenanceFillResult {
  readonly amount: number;
  readonly editedUnits: readonly string[];
}

/** After a fill every flat has an amount, so one that still differs was not overwritten unless edited since. */
export function isKeptFlat(
  review: MaintenanceReview | null,
  row: Pick<CommunityOwnerRecord, 'unitNumber' | 'monthlyMaintenance'>,
): boolean {
  return (
    review !== null &&
    review.keptCount > 0 &&
    row.monthlyMaintenance !== null &&
    row.monthlyMaintenance !== review.amount &&
    !review.editedUnits.includes(row.unitNumber)
  );
}

export interface CommunitiesState {
  readonly sessionEpoch: number;
  readonly items: readonly CommunitySummary[];
  readonly listStatus: RequestStatus;
  readonly listError: string | null;
  readonly listGeneration: number;
  readonly hasLoadedList: boolean;
  readonly selectedCommunityId: string | null;
  readonly activeId: string | null;
  readonly activeDetail: CommunityDetail | null;
  readonly detailStatus: RequestStatus;
  readonly detailError: string | null;
  readonly detailGeneration: number;
  readonly accessGeneration: number;
  readonly accessSuspendedForId: string | null;
  /** Pages that show no residents ask for the count alone. */
  readonly registerView: 'rows' | 'count';
  readonly owners: readonly CommunityOwnerRecord[];
  readonly ownersTotalCount: number;
  readonly ownersFilteredCount: number;
  readonly ownersNextCursor: string | null;
  readonly ownersQuery: string;
  readonly ownersLoadingMore: boolean;
  readonly ownersReverifyRequired: boolean;
  readonly ownersStatus: RequestStatus;
  readonly ownersError: string | null;
  readonly ownersGeneration: number;
  readonly ownersTargetId: string | null;
  readonly createStatus: 'idle' | 'submitting' | 'reconciling' | 'error';
  readonly createError: string | null;
  readonly createFieldErrors: Readonly<Partial<Record<CreateFieldName, string>>>;
  readonly createOwnerErrors: readonly OwnerFieldServerError[];
  readonly pendingCreate: PendingCreateAttempt | null;
  readonly addOwnersStatus: 'idle' | 'submitting' | 'error';
  readonly addOwnersError: string | null;
  readonly addOwnersFieldErrors: readonly OwnerFieldServerError[];
  readonly addOwnersTargetId: string | null;
  readonly pendingAddOwners: PendingAddOwnersAttempt | null;
  readonly renameStatus: 'idle' | 'submitting' | 'conflict' | 'error';
  readonly renameError: string | null;
  readonly renameConflict: RenameConflict | null;
  readonly renameTargetId: string | null;
  readonly maintenanceStatus: 'idle' | 'submitting' | 'error';
  readonly maintenanceError: string | null;
  readonly maintenanceReview: MaintenanceReview | null;
  readonly notice: CommunityNotice;
}

export const INITIAL_COMMUNITIES_STATE: CommunitiesState = {
  sessionEpoch: 0,
  items: [],
  listStatus: 'idle',
  listError: null,
  listGeneration: 0,
  hasLoadedList: false,
  selectedCommunityId: null,
  activeId: null,
  activeDetail: null,
  detailStatus: 'idle',
  detailError: null,
  detailGeneration: 0,
  accessGeneration: 0,
  accessSuspendedForId: null,
  registerView: 'rows',
  owners: [],
  ownersTotalCount: 0,
  ownersFilteredCount: 0,
  ownersNextCursor: null,
  ownersQuery: '',
  ownersLoadingMore: false,
  ownersReverifyRequired: false,
  ownersStatus: 'idle',
  ownersError: null,
  ownersGeneration: 0,
  ownersTargetId: null,
  createStatus: 'idle',
  createError: null,
  createFieldErrors: {},
  createOwnerErrors: [],
  pendingCreate: null,
  addOwnersStatus: 'idle',
  addOwnersError: null,
  addOwnersFieldErrors: [],
  addOwnersTargetId: null,
  pendingAddOwners: null,
  renameStatus: 'idle',
  renameError: null,
  renameConflict: null,
  renameTargetId: null,
  maintenanceStatus: 'idle',
  maintenanceError: null,
  maintenanceReview: null,
  notice: null,
};

export const CLEARED_ADD_OWNERS_STATE: Pick<
  CommunitiesState,
  'addOwnersStatus' | 'addOwnersError' | 'addOwnersFieldErrors' | 'addOwnersTargetId' | 'pendingAddOwners'
> = {
  addOwnersStatus: 'idle',
  addOwnersError: null,
  addOwnersFieldErrors: [],
  addOwnersTargetId: null,
  pendingAddOwners: null,
};

export const CLEARED_RENAME_STATE: Pick<
  CommunitiesState,
  'renameStatus' | 'renameError' | 'renameConflict' | 'renameTargetId'
> = {
  renameStatus: 'idle',
  renameError: null,
  renameConflict: null,
  renameTargetId: null,
};

export const CLEARED_MAINTENANCE_STATE: Pick<CommunitiesState, 'maintenanceStatus' | 'maintenanceError'> = {
  maintenanceStatus: 'idle',
  maintenanceError: null,
};

export function clearedOwnersListState(
  current: CommunitiesState,
): Pick<
  CommunitiesState,
  | 'owners'
  | 'ownersTotalCount'
  | 'ownersFilteredCount'
  | 'ownersNextCursor'
  | 'ownersQuery'
  | 'ownersLoadingMore'
  | 'ownersReverifyRequired'
  | 'ownersStatus'
  | 'ownersError'
  | 'ownersGeneration'
  | 'ownersTargetId'
  | 'maintenanceReview'
  | 'notice'
> {
  return {
    owners: [],
    ownersTotalCount: 0,
    ownersFilteredCount: 0,
    ownersNextCursor: null,
    ownersQuery: '',
    ownersLoadingMore: false,
    ownersReverifyRequired: false,
    ownersStatus: 'idle',
    ownersError: null,
    ownersGeneration: current.ownersGeneration + 1,
    ownersTargetId: null,
    maintenanceReview: null,
    // This notice names a flat, so it must not outlive the register it describes.
    notice: current.notice?.kind === 'maintenanceSaved' ? null : current.notice,
  };
}

export function invalidateInFlightList(
  current: CommunitiesState,
): Pick<CommunitiesState, 'listGeneration' | 'listStatus'> {
  return {
    listGeneration: current.listGeneration + 1,
    listStatus: current.listStatus === 'loading' ? 'idle' : current.listStatus,
  };
}

export function fingerprintOwners(owners?: readonly CommunityOwnerInput[]): string {
  const rows = (owners ?? []).map(owner => [
    owner.unitNumber,
    owner.ownerName,
    owner.mobile,
    owner.email,
  ]);
  return JSON.stringify(rows);
}

export function fingerprintCreate(fields: CreateCommunityFields): string {
  const base = [
    fields.name,
    fields.address,
    fields.stateCode,
    fields.pinCode,
    fields.contactPhone,
    fields.contactEmail,
  ];
  if (!fields.owners || fields.owners.length === 0) {
    return JSON.stringify(base);
  }
  return JSON.stringify([...base, fields.owners.map(owner => [owner.unitNumber, owner.ownerName, owner.mobile, owner.email])]);
}

export function toCommunitySummary(detail: CommunityDetail): CommunitySummary {
  return { id: detail.id, name: detail.name, roles: detail.roles };
}
