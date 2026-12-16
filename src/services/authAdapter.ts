import { ROLE_CONFIGS } from '../config/roles';
import type { AuthResult, AuthSession, LoginCredentials, UserRole } from '../types/auth';

const SESSION_STORAGE_KEY = 'bi_auth_session_v1';
const TOKEN_STORAGE_KEY = 'bi_access_token_v1';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

export function getStoredAccessToken(): string | null {
  return sessionStorage.getItem(TOKEN_STORAGE_KEY);
}

export function clearStoredAuth(): void {
  sessionStorage.removeItem(SESSION_STORAGE_KEY);
  sessionStorage.removeItem(TOKEN_STORAGE_KEY);
}

function isTokenExpired(token: string): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
    if (typeof payload.exp !== 'number') return false;
    return payload.exp * 1000 <= Date.now();
  } catch {
    return true;
  }
}

/**
 * Backend-agnostic authentication adapter interface.
 * Production deployments should swap DemoAuthAdapter for ApiAuthAdapter
 * backed by hashed passwords, HTTP-only session cookies, and server-side RBAC.
 */
export interface AuthAdapter {
  login(credentials: LoginCredentials): Promise<AuthResult>;
  logout(): Promise<void>;
  getSession(): AuthSession | null;
}

interface DemoAccountRecord {
  id: string;
  username: string;
  password: string;
  displayName: string;
  role: UserRole;
}

/**
 * Development-only demo accounts.
 * Never ship hardcoded credentials in production builds; in production,
 * Vite's import.meta.env.DEV is false and ApiAuthAdapter should be used.
 */
const DEV_DEMO_ACCOUNTS: Record<UserRole, DemoAccountRecord> = {
  analyst: {
    id: 'usr_analyst_01',
    username: import.meta.env.VITE_DEMO_ANALYST_USER ?? 'analyst',
    password: import.meta.env.VITE_DEMO_ANALYST_PASS ?? 'Analyst@BI2026',
    displayName: 'Senior Data Analyst',
    role: 'analyst',
  },
  owner: {
    id: 'usr_owner_01',
    username: import.meta.env.VITE_DEMO_OWNER_USER ?? 'owner',
    password: import.meta.env.VITE_DEMO_OWNER_PASS ?? 'Owner@BI2026',
    displayName: 'Business Owner',
    role: 'owner',
  },
};

function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function isValidSessionPayload(raw: unknown): raw is AuthSession {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<AuthSession>;
  if (!candidate.user || typeof candidate.user !== 'object') return false;
  if (candidate.user.role !== 'analyst' && candidate.user.role !== 'owner') return false;
  if (typeof candidate.expiresAt !== 'number' || candidate.expiresAt <= Date.now()) {
    return false;
  }
  return typeof candidate.sessionId === 'string' && candidate.sessionId.length > 0;
}

export class DemoAuthAdapter implements AuthAdapter {
  async login(credentials: LoginCredentials): Promise<AuthResult> {
    // Simulate realistic enterprise auth latency
    await new Promise((resolve) => setTimeout(resolve, 650));

    const normalizedUsername = credentials.username.trim().toLowerCase();
    const expectedAccount = DEV_DEMO_ACCOUNTS[credentials.role];

    if (!expectedAccount) {
      return {
        success: false,
        error: 'Invalid authentication role specified.',
      };
    }

    const isMatch =
      normalizedUsername === expectedAccount.username.toLowerCase() &&
      credentials.password === expectedAccount.password;

    if (!isMatch) {
      return {
        success: false,
        error: `Invalid credentials for ${ROLE_CONFIGS[credentials.role].label} access. Please verify your username and password.`,
      };
    }

    // Permissions are strictly assigned by the role definition, never by client input.
    const roleConfig = ROLE_CONFIGS[expectedAccount.role];
    const now = Date.now();
    const session: AuthSession = {
      user: {
        id: expectedAccount.id,
        username: expectedAccount.username,
        displayName: expectedAccount.displayName,
        role: expectedAccount.role,
        permissions: [...roleConfig.permissions],
        readOnly: roleConfig.readOnly,
      },
      issuedAt: now,
      expiresAt: now + SESSION_TTL_MS,
      sessionId: generateSessionId(),
    };

    // Authenticate with the backend API to obtain a valid signed JWT token
    let accessToken: string | null = null;
    try {
      const tokenResp = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: expectedAccount.username,
          password: credentials.password,
          role: expectedAccount.role,
        }),
      });
      if (!tokenResp.ok) {
        const errPayload = (await tokenResp.json().catch(() => ({}))) as { detail?: string };
        return {
          success: false,
          error: errPayload.detail ?? 'Authentication failed on server. Please verify your credentials.',
        };
      }
      const tokenData = (await tokenResp.json()) as { access_token?: string };
      accessToken = tokenData.access_token ?? null;
    } catch {
      return {
        success: false,
        error: 'Unable to reach the authentication server. Please ensure the backend is running.',
      };
    }

    if (!accessToken) {
      return {
        success: false,
        error: 'Authentication server did not return a valid access token.',
      };
    }

    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    sessionStorage.setItem(TOKEN_STORAGE_KEY, accessToken);

    return { success: true, session };
  }

  async logout(): Promise<void> {
    clearStoredAuth();
  }

  getSession(): AuthSession | null {
    try {
      const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
      const token = sessionStorage.getItem(TOKEN_STORAGE_KEY);
      if (!raw || !token || isTokenExpired(token)) {
        clearStoredAuth();
        return null;
      }
      const parsed: unknown = JSON.parse(raw);
      if (!isValidSessionPayload(parsed)) {
        clearStoredAuth();
        return null;
      }
      // Re-hydrate canonical permissions from role config so tampered storage cannot escalate privileges
      const canonical = ROLE_CONFIGS[parsed.user.role];
      return {
        ...parsed,
        user: {
          ...parsed.user,
          permissions: [...canonical.permissions],
          readOnly: canonical.readOnly,
        },
      };
    } catch {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
  }
}

/**
 * Production API adapter template for server-side authentication & RBAC.
 * Replace DemoAuthAdapter with ApiAuthAdapter when connecting to the backend API.
 */
export class ApiAuthAdapter implements AuthAdapter {
  private readonly baseUrl: string;

  constructor(baseUrl = '/api/v1/auth') {
    this.baseUrl = baseUrl;
  }

  async login(credentials: LoginCredentials): Promise<AuthResult> {
    const response = await fetch(`${this.baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(credentials),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => ({}))) as { message?: string };
      return {
        success: false,
        error: payload.message ?? 'Authentication failed. Please try again.',
      };
    }

    const session = (await response.json()) as AuthSession;
    return { success: true, session };
  }

  async logout(): Promise<void> {
    await fetch(`${this.baseUrl}/logout`, {
      method: 'POST',
      credentials: 'include',
    });
  }

  getSession(): AuthSession | null {
    return null;
  }
}

export const authAdapter: AuthAdapter = new DemoAuthAdapter();
