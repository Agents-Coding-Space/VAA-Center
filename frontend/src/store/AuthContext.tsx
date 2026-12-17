import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiRequest, getToken, setToken } from '../services/api';

export interface User {
  id: number;
  username: string;
  full_name: string;
  role: 'ADMIN' | 'MEMBER';
  theme: 'light' | 'dark';
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  theme: 'light' | 'dark';
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  toggleTheme: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    apiRequest<{ user: User }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        setTheme(res.user.theme || 'light');
      })
      .catch(() => {
        setToken(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const login = async (username: string, password: string) => {
    const res = await apiRequest<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setToken(res.token);
    setUser(res.user);
    setTheme(res.user.theme || 'light');
  };

  const logout = () => {
    setToken(null);
    setUser(null);
  };

  const toggleTheme = async () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(nextTheme);
    if (user) {
      try {
        const res = await apiRequest<{ user: User }>('/api/auth/theme', {
          method: 'PATCH',
          body: JSON.stringify({ theme: nextTheme }),
        });
        setUser(res.user);
      } catch {
        // revert not strictly needed; local state remains responsive
      }
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, theme, login, logout, toggleTheme }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
