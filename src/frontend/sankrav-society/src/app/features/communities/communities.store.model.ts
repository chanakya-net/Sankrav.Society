import type { CommunityDetail, CommunitySummary, CreateCommunityRequest } from '@sankrav.society/api';
import type { CreateFieldName } from './communities.errors';

export type RequestStatus = 'idle' | 'loading' | 'loaded' | 'error';

export type CommunityNotice =
  | { readonly kind: 'accessChanged' }
  | { readonly kind: 'permissionsChanged' }
  | { readonly kind: 'created'; readonly name: string }
  | { readonly kind: 'renamed'; readonly name: string }
  | null;

export interface RenameConflict {
  readonly communityId: string;
  readonly latestName: string;
  readonly latestVersion: number;
  readonly attemptedName: string;
}

export interface PendingCreateAttempt {
  readonly requestId: string;
  readonly payloadFingerprint: string;
  readonly createdCommunityId: string | null;
  readonly createdCommunityName: string | null;
}

export type CreateCommunityFields = Omit<CreateCommunityRequest, 'requestId'>;

export interface CreateCommunitySubmission {
  readonly fields: CreateCommunityFields;
  readonly onCreated?: () => void;
}

export interface RenameCommunityPayload {
  readonly communityId: string;
  readonly name: string;
  readonly version: number;
  readonly onComplete?: () => void;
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
  readonly createStatus: 'idle' | 'submitting' | 'reconciling' | 'error';
  readonly createError: string | null;
  readonly createFieldErrors: Readonly<Partial<Record<CreateFieldName, string>>>;
  readonly pendingCreate: PendingCreateAttempt | null;
  readonly renameStatus: 'idle' | 'submitting' | 'conflict' | 'error';
  readonly renameError: string | null;
  readonly renameConflict: RenameConflict | null;
  readonly renameTargetId: string | null;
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
  createStatus: 'idle',
  createError: null,
  createFieldErrors: {},
  pendingCreate: null,
  renameStatus: 'idle',
  renameError: null,
  renameConflict: null,
  renameTargetId: null,
  notice: null,
};

export function fingerprintCreate(fields: CreateCommunityFields): string {
  return JSON.stringify([
    fields.name,
    fields.address,
    fields.stateCode,
    fields.pinCode,
    fields.contactPhone,
    fields.contactEmail,
  ]);
}

export function toCommunitySummary(detail: CommunityDetail): CommunitySummary {
  return { id: detail.id, name: detail.name, roles: detail.roles };
}
