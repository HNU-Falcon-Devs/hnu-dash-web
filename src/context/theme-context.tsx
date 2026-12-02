'use client';

/**
 * Theme Context for HNU DASH.
 * Uses useSyncExternalStore for React 19 compliance, zero-cascading-render state,
 * and reliable light/dark/system mode resolution with defensive browser guards.
 */

import React, {
  createContext,
  useContext,
  useCallback,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';

export type Theme = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

interface ThemeContextValue {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => boolean;
  registerWorkspace: () => () => void;
}

const THEME_STORAGE_KEY = 'hnu-dash-theme';

// Storage event listener for cross-component and cross-tab reactivity
function subscribeStorage(callback: () => void) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('storage', callback);
  return () => window.removeEventListener('storage', callback);
}

function getStoredThemeSnapshot(): Theme {
  if (typeof window === 'undefined') return 'system';
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') {
      return saved;
    }
  } catch {
    // Ignore storage read errors
  }
  return 'system';
}

function getServerThemeSnapshot(): Theme {
  return 'system';
}

// Media query listener for OS dark mode changes with defensive check
function subscribeMediaQuery(callback: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', callback);
  return () => mq.removeEventListener('change', callback);
}

function getMediaSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function getServerMediaSnapshot(): boolean {
  return false;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [workspaces, setWorkspaces] = useState(0);
  const registerWorkspace = useCallback(() => {
    setWorkspaces(count => count + 1);
    return () => setWorkspaces(count => count - 1);
  }, []);
  const savedTheme = useSyncExternalStore(
    subscribeStorage,
    getStoredThemeSnapshot,
    getServerThemeSnapshot
  );

  const systemPrefersDark = useSyncExternalStore(
    subscribeMediaQuery,
    getMediaSnapshot,
    getServerMediaSnapshot
  );

  // Only a server-verified workspace mount makes a browser preference effective.
  // This is presentation state, never an authorization or session signal.
  const theme: Theme = workspaces > 0 ? savedTheme : 'system';
  const resolvedTheme: ResolvedTheme =
    theme === 'system' ? (systemPrefersDark ? 'dark' : 'light') : theme;

  // Synchronize documentElement class with resolvedTheme
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedTheme === 'dark');
    root.dataset.dashTheme = resolvedTheme;
    return () => {
      root.classList.remove('dark');
      delete root.dataset.dashTheme;
    };
  }, [resolvedTheme]);

  const setTheme = (newTheme: Theme): boolean => {
    if (workspaces === 0) return false;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, newTheme);
      // Dispatch a synthetic storage event for immediate local subscriber update
      window.dispatchEvent(new Event('storage'));
      return true;
    } catch {
      return false;
    }
  };

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme, registerWorkspace }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}

/** Register only the mounted verified AppShell; leaving it restores System. */
export function useWorkspaceAppearance(active: boolean) {
  const { registerWorkspace } = useTheme();
  useLayoutEffect(() => {
    if (active) return registerWorkspace();
  }, [active, registerWorkspace]);
}
