'use client';

import React from 'react';
import { cn } from '@/utils/cn';

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      isLoading = false,
      disabled,
      children,
      ...props
    },
    ref
  ) => {
    const baseStyles =
      'dash-focus inline-flex min-h-10 items-center justify-center rounded-lg font-medium no-underline disabled:pointer-events-none disabled:opacity-60 cursor-pointer select-none motion-safe:transition-[background-color,border-color,color,filter,transform]';

    const variants = {
      primary: 'border border-transparent bg-dash-primary text-dash-on-primary shadow-xs hover:brightness-95 dark:hover:brightness-110 active:scale-[0.99]',
      secondary: 'border border-transparent bg-dash-secondary text-dash-on-secondary shadow-xs hover:brightness-95 dark:hover:brightness-110 active:scale-[0.99]',
      outline: 'border border-dash-control bg-dash-surface text-foreground hover:bg-dash-elevated active:scale-[0.99]',
      ghost: 'text-foreground hover:bg-dash-elevated',
      danger: 'border border-dash-error-fg/30 bg-dash-error-bg text-dash-error-fg hover:brightness-95 dark:hover:brightness-110 active:scale-[0.99]',
    };

    const sizes = {
      sm: 'text-xs px-2.5 py-1.5 gap-1.5',
      md: 'text-sm px-4 py-2 gap-2',
      lg: 'text-base px-5 py-2.5 gap-2.5',
    };

    return (
      <button
        ref={ref}
        disabled={disabled || isLoading}
        className={cn(baseStyles, variants[variant], sizes[size], className)}
        {...props}
      >
        {isLoading && (
          <svg
            className="motion-safe:animate-spin -ml-0.5 h-4 w-4 text-current"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';
