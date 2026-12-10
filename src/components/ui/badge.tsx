import type { HTMLAttributes } from 'react';
import { cn } from '@/utils/cn';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'primary' | 'success' | 'info' | 'warning' | 'danger' | 'outline';
  size?: 'sm' | 'md';
  dot?: boolean;
}

export function Badge({ className, variant = 'default', size = 'sm', dot = false, children, ...props }: BadgeProps) {
  const variants = {
    default: 'bg-dash-elevated text-dash-muted border-dash-border',
    primary: 'bg-dash-brand-soft text-dash-brand-text border-dash-border',
    success: 'bg-dash-success-bg text-dash-success-fg border-dash-border',
    info: 'bg-dash-info-bg text-dash-info-fg border-dash-border',
    warning: 'bg-dash-warning-bg text-dash-warning-fg border-dash-border',
    danger: 'bg-dash-error-bg text-dash-error-fg border-dash-border',
    outline: 'bg-transparent text-dash-muted border-dash-border',
  };
  const sizes = { sm: 'text-xs px-2.5 py-0.5 gap-1.5', md: 'text-sm px-3 py-1 gap-2' };

  return (
    <span className={cn('inline-flex items-center rounded-full border font-medium motion-safe:transition-colors select-none', variants[variant], sizes[size], className)} {...props}>
      {dot && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />}
      {children}
    </span>
  );
}
