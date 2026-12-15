'use client';

import { cn } from '@/utils/cn';
import Link from 'next/link';
import { BrandMarks } from '@/components/brand-marks';

export interface SidebarProps { className?: string; onItemClick?: () => void; onClose?: () => void; showCloseButton?: boolean; showEvaluationNotice?: boolean; activePath?: '/' | '/organizations' | '/events' | '/attendance' | '/settings' }

const navigation = [
  { label: 'Home', href: '/' },
  { label: 'Events', href: '/events' },
  { label: 'My attendance', href: '/attendance' },
  { label: 'Organizations', href: '/organizations' },
] as const;

export function Sidebar({ className, onItemClick, onClose, showCloseButton = false, showEvaluationNotice = true, activePath = '/' }: SidebarProps = {}) {
  return (
    <aside className={cn('sticky top-0 flex h-dvh w-60 max-w-full shrink-0 flex-col overflow-y-auto border-r border-dash-border bg-dash-surface', className)}>
      <div className="flex items-center justify-between border-b border-dash-border p-5">
        <div className="min-w-0 space-y-2"><BrandMarks /><div><h1 className="text-lg font-bold tracking-tight text-dash-brand-text">HNU DASH</h1><p className="text-xs text-dash-muted">Holy Name University</p></div></div>
        {showCloseButton && <button type="button" onClick={onClose} aria-label="Close navigation menu" className="dash-focus flex size-10 shrink-0 items-center justify-center rounded-lg border border-dash-control text-xl text-foreground hover:bg-dash-elevated">×</button>}
      </div>
      <nav aria-label="Primary navigation" className="flex-1 space-y-1 p-4">
        {navigation.map((item) => {
          const active = item.href === activePath;
          return <Link key={item.label} href={item.href} onClick={onItemClick}
            aria-current={active ? 'page' : undefined}
            className={cn('dash-focus flex min-h-10 items-center rounded-lg border-l-4 px-3 py-2 text-sm motion-safe:transition-colors',
              active ? 'border-dash-brand-text bg-dash-brand-soft font-semibold text-dash-brand-text' : 'border-transparent font-medium text-dash-muted hover:bg-dash-elevated')}>
            {item.label}
          </Link>;
        })}
      </nav>
      {showEvaluationNotice && <p className="border-t border-dash-border p-5 text-xs leading-5 text-dash-muted">Use synthetic data unless approved for closed alpha. Not approved for institutional attendance.</p>}
    </aside>
  );
}
