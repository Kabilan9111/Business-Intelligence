import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { authAdapter, clearStoredAuth } from '../services/authAdapter';
import type { AuthResult, AuthSession, AuthUser, LoginCredentials, Permission } from '../types/auth';

interface AuthContextValue {
  session: AuthSession | null;
  user: AuthUser | null;
  isAuthenticated: boolean;
  login: (credentials: LoginCredentials) => Promise<AuthResult>;
  logout: () => Promise<void>;
  hasPermission: (permission: Permission) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => authAdapter.getSession());

  useEffect(() => {
    const handleUnauthorized = () => {
      clearStoredAuth();
      setSession(null);
    };
    window.addEventListener('bi:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('bi:unauthorized', handleUnauthorized);
  }, []);

  const login = useCallback(async (credentials: LoginCredentials): Promise<AuthResult> => {
    const result = await authAdapter.login(credentials);
    if (result.success && result.session) {
      setSession(result.session);
    }
    return result;
  }, []);

  const logout = useCallback(async () => {
    await authAdapter.logout();
    setSession(null);
  }, []);

  const hasPermission = useCallback(
    (permission: Permission) => {
      if (!session) return false;
      return session.user.permissions.includes(permission);
    },
    [session],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      isAuthenticated: Boolean(session),
      login,
      logout,
      hasPermission,
    }),
    [session, login, logout, hasPermission],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
