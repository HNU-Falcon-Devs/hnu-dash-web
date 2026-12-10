'use client';

import Link from 'next/link';
import { SignOutButton } from '@/components/auth/sign-out-button';

export interface HeaderProps { onMenuClick?: () => void; isMenuOpen?: boolean; userEmail?: string; isSettings?: boolean }

export function Header({ onMenuClick, isMenuOpen = false, userEmail, isSettings = false }: HeaderProps = {}) {
  return (
    <header className="z-30 flex min-h-16 flex-wrap items-center justify-between gap-2 border-b border-dash-border bg-dash-surface px-4 py-2 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <button type="button" onClick={onMenuClick} aria-label="Open navigation menu" aria-controls="mobile-navigation" aria-expanded={isMenuOpen} className="dash-focus flex size-10 shrink-0 items-center justify-center rounded-lg border border-dash-control text-foreground hover:bg-dash-elevated lg:hidden">
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" d="M4 6h16M4 12h16M4 18h16" /></svg>
        </button>
        <div><p className="font-semibold text-dash-brand-text lg:hidden">HNU DASH</p><p className="text-sm font-semibold text-foreground">Management workspace</p></div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">{userEmail !== undefined && <><Link href="/settings" aria-current={isSettings ? 'page' : undefined} className="dash-focus inline-flex min-h-10 items-center rounded-lg px-3 text-sm font-semibold text-dash-brand-text hover:bg-dash-brand-soft aria-[current=page]:bg-dash-brand-soft">Settings</Link><span className="hidden max-w-48 truncate text-xs text-dash-muted lg:inline" title={userEmail}>{userEmail}</span><SignOutButton /></>}</div>
    </header>
  );
}
