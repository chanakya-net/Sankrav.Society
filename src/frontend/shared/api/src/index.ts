export interface AntiforgeryToken { token: string }
export interface SocietySession { authenticated: boolean }
export interface IdentityStart { tabDigest: string; returnPage: string; requireMfa: boolean }
export interface IdentityNavigation { navigationUrl: string }
export interface IdentityCompletion { tabSecret: string }
