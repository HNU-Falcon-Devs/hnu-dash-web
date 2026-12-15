import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Providers } from '@/components/providers';
import { AppShell } from './app-shell';

describe('mobile navigation drawer', () => {
  it('offers only supported common routes with the current page marked', () => {
    render(<Providers><AppShell activePath="/events" /></Providers>);
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(within(nav).getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Home', '/'], ['Events', '/events'], ['My attendance', '/attendance'], ['Organizations', '/organizations'],
    ]);
    expect(within(nav).getByRole('link', { name: 'Events' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
  });

  it('retains the evaluation notice for non-Home content', () => {
    render(<Providers><AppShell activePath="/events"><h2>Events</h2></AppShell></Providers>);
    expect(screen.getByText(/Use synthetic data unless approved for closed alpha/)).toBeInTheDocument();
  });

  it('focuses the drawer, closes with Escape, and restores focus to the opener', () => {
    render(<Providers><AppShell /></Providers>);
    const opener = screen.getByRole('button', { name: 'Open navigation menu' });
    opener.focus();
    fireEvent.click(opener);

    const drawer = screen.getByRole('dialog', { name: 'Mobile navigation' });
    expect(opener).toHaveAttribute('aria-expanded', 'true');
    expect(within(drawer).getByRole('button', { name: 'Close navigation menu' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Mobile navigation' })).not.toBeInTheDocument();
    expect(opener).toHaveAttribute('aria-expanded', 'false');
    expect(opener).toHaveFocus();
  });

  it('releases the drawer focus trap when switching to the desktop layout', () => {
    const original = window.matchMedia;
    const desktop = Object.assign(new EventTarget(), {
      matches: false, media: '(min-width: 64rem)', onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(),
    });
    window.matchMedia = vi.fn((query: string) =>
      query === desktop.media ? desktop as MediaQueryList : original(query));
    try {
      render(<Providers><AppShell /></Providers>);
      const opener = screen.getByRole('button', { name: 'Open navigation menu' });
      opener.focus();
      fireEvent.click(opener);
      expect(screen.getByRole('dialog', { name: 'Mobile navigation' })).toBeInTheDocument();
      act(() => {
        desktop.matches = true;
        desktop.dispatchEvent(new Event('change'));
      });
      expect(screen.queryByRole('dialog', { name: 'Mobile navigation' })).not.toBeInTheDocument();
      expect(opener).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByRole('main')).toHaveFocus();
      const home = screen.getByRole('link', { name: 'Home' });
      home.focus();
      expect(home).toHaveFocus();
    } finally {
      window.matchMedia = original;
    }
  });

  it('contains focus while open and restores it after closing with the drawer button', () => {
    render(<Providers><AppShell /></Providers>);
    const opener = screen.getByRole('button', { name: 'Open navigation menu' });
    opener.focus();
    fireEvent.click(opener);

    const drawer = screen.getByRole('dialog', { name: 'Mobile navigation' });
    const close = within(drawer).getByRole('button', { name: 'Close navigation menu' });
    const last = within(drawer).getByRole('link', { name: 'Organizations' });

    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(close).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();

    opener.focus();
    expect(close).toHaveFocus();

    fireEvent.click(close);
    expect(opener).toHaveFocus();
  });
});
