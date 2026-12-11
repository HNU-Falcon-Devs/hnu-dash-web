'use client';

import React from 'react';
import { Sidebar } from './sidebar';
import { Header } from './header';
import { WorkspaceView } from './workspace-view';
import type { AccountIdentity } from '@/lib/account-identity';
import { useWorkspaceAppearance } from '@/context/theme-context';

export function AppShell({ userEmail, identity, activePath = "/", children }: { userEmail?: string; identity?: AccountIdentity | null; activePath?: "/" | "/organizations" | "/events" | "/attendance" | "/settings"; children?: React.ReactNode } = {}) {
  useWorkspaceAppearance(userEmail !== undefined);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = React.useState(false);
  const drawerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!isMobileMenuOpen) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const drawer = drawerRef.current;
    if (!drawer) return;

    const focusableSelector = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const getFocusable = () => Array.from(drawer.querySelectorAll<HTMLElement>(focusableSelector));
    (getFocusable()[0] ?? drawer).focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsMobileMenuOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = getFocusable();
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        drawer.focus();
      } else if (!drawer.contains(document.activeElement) || (event.shiftKey && document.activeElement === first)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const containFocus = (event: FocusEvent) => {
      if (!drawer.contains(event.target as Node)) (getFocusable()[0] ?? drawer).focus();
    };

    // Match Tailwind's lg boundary: a hidden drawer must not retain its focus trap.
    const desktop = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 64rem)') : null;
    const handleViewportChange = () => {
      if (desktop?.matches) setIsMobileMenuOpen(false);
    };
    desktop?.addEventListener('change', handleViewportChange);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('focusin', containFocus);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('focusin', containFocus);
      desktop?.removeEventListener('change', handleViewportChange);
      if (desktop?.matches) document.getElementById('main-content')?.focus();
      else previouslyFocused?.focus();
    };
  }, [isMobileMenuOpen]);

  return (
    <div className="flex min-h-screen bg-background font-sans text-foreground antialiased">
      <a href="#main-content" className="dash-focus sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-dash-surface focus:p-3 focus:text-dash-secondary">Skip to main content</a>
      {/* Desktop navigation */}
      <Sidebar className="hidden lg:flex" activePath={activePath} showEvaluationNotice={children != null} />

      {/* Mobile navigation drawer */}
      {isMobileMenuOpen && (
        <div id="mobile-navigation" className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Mobile navigation">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setIsMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div ref={drawerRef} tabIndex={-1} className="relative z-10 h-dvh w-60 max-w-[85vw] overflow-y-auto bg-dash-surface shadow-xl">
            <Sidebar
              activePath={activePath}
              showEvaluationNotice={children != null}
              showCloseButton
              onClose={() => setIsMobileMenuOpen(false)}
              onItemClick={() => setIsMobileMenuOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        <Header onMenuClick={() => setIsMobileMenuOpen(true)} isMenuOpen={isMobileMenuOpen} userEmail={userEmail} isSettings={activePath === '/settings'} />
        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
          {children ?? <WorkspaceView identity={identity} />}
        </main>
      </div>
    </div>
  );
}
