'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { cn } from '@/utils/cn';

export interface ModalProps { isOpen: boolean; onClose: () => void; title: ReactNode; drawer?: boolean; description?: string; children: ReactNode; className?: string; maxWidth?: 'sm' | 'md' | 'lg' | 'xl' }

const focusableSelector = 'a[href], button:not(:disabled), textarea:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), [tabindex]:not([tabindex="-1"])';

export function Modal({ isOpen, onClose, title, drawer, description, children, className, maxWidth = 'md' }: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const surfaceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const surface = surfaceRef.current;
    const getFocusable = () => Array.from(surface?.querySelectorAll<HTMLElement>(focusableSelector) ?? [])
      .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && !element.closest('[hidden], [aria-hidden="true"], [inert]'));
    (getFocusable()[0] ?? surface)?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
      if (event.key !== 'Tab' || !surface) return;
      const focusable = getFocusable();
      if (focusable.length === 0) { event.preventDefault(); surface.focus(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!surface.contains(document.activeElement) || document.activeElement === surface) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const containFocus = (event: FocusEvent) => {
      if (surface && !surface.contains(event.target as Node)) (getFocusable()[0] ?? surface).focus();
    };
    if (drawer) document.addEventListener('focusin', containFocus);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('focusin', containFocus);
      previouslyFocused?.focus();
    };
  }, [isOpen, onClose, drawer]);

  if (!isOpen) return null;
  const maxWidthClasses = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-lg', xl: 'max-w-xl' };

  return (
    <div className={drawer ? "fixed inset-0 z-50 flex" : "fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined}>
      <div className="fixed inset-0 bg-black/50" onClick={onClose} aria-hidden="true" />
      <div ref={surfaceRef} tabIndex={-1} className={cn('relative z-10 min-h-0 min-w-0 w-full max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain wrap-anywhere rounded-xl border border-dash-border bg-dash-surface p-4 text-foreground shadow-xl sm:max-h-[calc(100dvh-3rem)] sm:p-6', drawer ? 'dash-drawer' : maxWidthClasses[maxWidth], className)}>
        <div className="flex items-start justify-between border-b border-dash-border pb-4">
          <div><h2 id={titleId} className="text-lg font-semibold text-foreground">{title}</h2>{description && <p id={descriptionId} className="mt-1 text-sm text-dash-muted">{description}</p>}</div>
          <button onClick={onClose} type="button" className="dash-focus flex size-10 shrink-0 items-center justify-center rounded-lg border border-dash-control text-xl text-foreground hover:bg-dash-elevated" aria-label={drawer ? "Close navigation menu" : "Close modal"}>×</button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}
