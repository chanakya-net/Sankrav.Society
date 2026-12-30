export interface AntiforgeryToken {
  readonly token: string;
}

export interface SocietySession {
  readonly authenticated: boolean;
  readonly sessionTag: string;
}

export interface IdentityStart {
  readonly tabDigest: string;
  readonly returnPage: string;
  readonly requireMfa: boolean;
}

export interface IdentityNavigation {
  readonly navigationUrl: string;
}

export interface IdentityCompletion {
  readonly tabSecret: string;
}

export interface CommunitySummary {
  readonly id: string;
  readonly name: string;
  readonly roles: readonly string[];
}

export interface CommunityDetail {
  readonly id: string;
  readonly name: string;
  readonly roles: readonly string[];
  readonly version: number;
  readonly canRename: boolean;
}

export interface CommunityOwnerInput {
  readonly unitNumber: string;
  readonly ownerName: string;
  readonly mobile: string;
  readonly email: string | null;
}

export interface CommunityOwnerRecord {
  readonly unitNumber: string;
  readonly ownerName: string;
  readonly mobile: string;
  readonly email: string | null;
  readonly monthlyMaintenance: number | null;
}

export interface CommunityOwnersPage {
  readonly totalCount: number;
  readonly filteredCount: number;
  readonly items: readonly CommunityOwnerRecord[];
  readonly nextCursor: string | null;
}

export interface ListCommunityOwnersQuery {
  readonly limit?: number;
  readonly after?: string | null;
  readonly q?: string | null;
}

export interface CreateCommunityRequest {
  readonly name: string;
  readonly address: string;
  readonly stateCode: string;
  readonly pinCode: string;
  readonly contactPhone: string;
  readonly contactEmail: string;
  readonly requestId: string;
  readonly owners?: readonly CommunityOwnerInput[];
}

export interface AddCommunityOwnersRequest {
  readonly requestId: string;
  readonly owners: readonly CommunityOwnerInput[];
}

export interface RenameCommunityRequest {
  readonly name: string;
  readonly version: number;
}

export interface FillMaintenanceRequest {
  readonly amount: number;
}

export interface KeptMaintenance {
  readonly unitNumber: string;
  readonly amount: number;
}

export interface MaintenanceFillResult {
  readonly filledCount: number;
  /** Every flat that kept a different amount. `kept` lists only the first of them. */
  readonly keptCount: number;
  readonly kept: readonly KeptMaintenance[];
}

export interface UnitMaintenance {
  readonly unitNumber: string;
  readonly amount: number | null;
}

export interface ApiErrorResponse {
  readonly code?: string;
  readonly fields?: readonly string[];
}
