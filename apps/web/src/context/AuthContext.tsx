import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { UserRole } from '@findora/shared';
import {
  ApiClientError,
  apiRequest,
  setCachedCsrfToken,
  setUnauthorizedHandler,
} from '../lib/apiClient';

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  campusId: string;
}

interface AuthContextValue {
  user: AuthenticatedUser | null;
  loading: boolean;
  error: string | null;
  refreshSession: () => Promise<void>;
  login: (email: string, password: string) => Promise<AuthenticatedUser>;
  signup: (payload: {
    fullName: string;
    email: string;
    campusId: string;
    password: string;
    confirmPassword: string;
  }) => Promise<AuthenticatedUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshSession = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ user: AuthenticatedUser; csrfToken: string }>('/api/auth/me');
      setUser(res.user);
      setCachedCsrfToken(res.csrfToken);
    } catch (err) {
      setUser(null);
      setError(
        err instanceof ApiClientError && err.status === 401
          ? null
          : err instanceof ApiClientError
            ? err.message
            : 'Unable to verify your session. Check the API connection and retry.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      setError(null);
    });
    void refreshSession();
    return () => setUnauthorizedHandler(null);
  }, [refreshSession]);

  const login = async (email: string, password: string) => {
    const res = await apiRequest<{ user: AuthenticatedUser; csrfToken: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setCachedCsrfToken(res.csrfToken);
    setUser(res.user);
    setError(null);
    return res.user;
  };

  const signup = async (payload: {
    fullName: string;
    email: string;
    campusId: string;
    password: string;
    confirmPassword: string;
  }) => {
    const res = await apiRequest<{ user: AuthenticatedUser; csrfToken: string }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setCachedCsrfToken(res.csrfToken);
    setUser(res.user);
    setError(null);
    return res.user;
  };

  const logout = async () => {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    setCachedCsrfToken(null);
    setUser(null);
    setError(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, error, refreshSession, login, signup, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
