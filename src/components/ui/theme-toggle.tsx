'use client';

import React from 'react';
import { useTheme, type Theme } from '@/context/theme-context';
import { cn } from '@/utils/cn';

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const [storageError, setStorageError] = React.useState(false);
  function choose(value: Theme) {
    const saved = setTheme(value);
    setStorageError(!saved);
    return saved;
  }

  const options: { value: Theme; label: string; icon: React.ReactNode }[] = [
    {
      value: 'light',
      label: 'Light',
      icon: (
        <svg
          className="h-3.5 w-3.5"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth="2"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z"
          />
        </svg>
      ),
    },
    {
      value: 'dark',
      label: 'Dark',
      icon: (
        <svg
          className="h-3.5 w-3.5"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth="2"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z"
          />
        </svg>
      ),
    },
    {
      value: 'system',
      label: 'System',
      icon: (
        <svg
          className="h-3.5 w-3.5"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth="2"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0H3"
          />
        </svg>
      ),
    },
  ];

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        nextIndex = (index + 1) % options.length;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        nextIndex = (index - 1 + options.length) % options.length;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = options.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    if (choose(options[nextIndex].value)) {
      event.currentTarget.parentElement
        ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIndex]
        ?.focus();
    }
  };

  return (
    <div className={cn('space-y-2', className)}>
    <div
      className={cn(
        'inline-flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-dash-control bg-dash-elevated p-1'
      )}
      role="radiogroup"
      aria-label="Theme selection"
    >
      {options.map((opt, index) => {
        const isActive = theme === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-label={opt.label}
            aria-checked={isActive}
            tabIndex={isActive ? 0 : -1}
            onClick={() => choose(opt.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              'dash-focus flex min-h-10 min-w-10 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium motion-safe:transition-colors cursor-pointer',
              isActive
                ? 'border border-dash-control bg-dash-surface text-foreground font-semibold'
                : 'border border-transparent text-dash-muted hover:bg-dash-surface hover:text-foreground'
            )}
            title={`Switch to ${opt.label} mode`}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
    {storageError && <p role="alert" className="text-sm text-dash-error-fg">Appearance preference could not be saved. The current choice is unchanged.</p>}
    </div>
  );
}
