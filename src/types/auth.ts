export type UserRole = 'analyst' | 'owner';

export type AnalystPermission =
  | 'datasets:upload'
  | 'datasets:manage'
  | 'workflows:clean'
  | 'sql:execute'
  | 'reports:manage'
  | 'dashboards:configure'
  | 'insights:generate';

export type OwnerPermission =
  | 'overview:view'
  | 'analytics:sales'
  | 'intelligence:customer'
  | 'products:explore'
  | 'analytics:operational'
  | 'retention:view'
  | 'recommendations:view'
  | 'reports:download';

export type Permission = AnalystPermission | OwnerPermission;

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  permissions: readonly Permission[];
  readOnly: boolean;
}

export interface AuthSession {
  user: AuthUser;
  issuedAt: number;
  expiresAt: number;
  sessionId: string;
}

export interface LoginCredentials {
  username: string;
  password: string;
  role: UserRole;
}

export interface AuthResult {
  success: boolean;
  session?: AuthSession;
  error?: string;
}

export interface RoleUIConfig {
  role: UserRole;
  label: string;
  heading: string;
  subtitle: string;
  buttonText: string;
  redirectPath: string;
  readOnly: boolean;
  permissions: readonly Permission[];
  permissionLabels: readonly string[];
}
