export interface AntiforgeryToken {
  readonly token: string;
}

export interface SocietySession {
  readonly authenticated: boolean;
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

export interface CreateCommunityRequest {
  readonly name: string;
  readonly address: string;
  readonly stateCode: string;
  readonly pinCode: string;
  readonly contactPhone: string;
  readonly contactEmail: string;
  readonly requestId: string;
}

export interface RenameCommunityRequest {
  readonly name: string;
  readonly version: number;
}

export interface ApiErrorResponse {
  readonly code?: string;
}
