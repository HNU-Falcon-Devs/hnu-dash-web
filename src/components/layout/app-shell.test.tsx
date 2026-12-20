import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Providers } from '@/components/providers';
import { AppShell } from './app-shell';

describe('workspace drawer', () => {
  it('offers only supported common routes with the current page marked', () => {
    render(<Providers><AppShell activePath="/events" /></Providers>);
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(document.body).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(within(nav).getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Home', '/'], ['Events', '/events'], ['My attendance', '/attendance'], ['Organizations', '/organizations'], ['Settings', '/settings'],
    ]);
    expect(within(nav).getByRole('link', { name: 'Events' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
  });

  it('retains the evaluation notice for non-Home content', () => {
    render(<Providers><AppShell activePath="/events"><h2>Events</h2></AppShell></Providers>);
    expect(screen.getByText(/Closed alpha/)).toBeInTheDocument();
  });

  it('focuses the drawer, closes with Escape, and restores focus to the opener', () => {
    render(<Providers><AppShell /></Providers>);
    const opener = screen.getByRole('button', { name: 'Open navigation menu' });
    opener.focus();
    fireEvent.click(opener);

    const drawer = screen.getByRole('dialog', { name: 'HNU DASH navigation' });
    expect(opener).toHaveAttribute('aria-expanded', 'true');
    expect(within(drawer).getByRole('button', { name: 'Close navigation menu' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'HNU DASH navigation' })).not.toBeInTheDocument();
    expect(opener).toHaveAttribute('aria-expanded', 'false');
    expect(opener).toHaveFocus();
  });

  it('contains focus while open and restores it after closing with the drawer button', () => {
    render(<Providers><AppShell /></Providers>);
    const opener = screen.getByRole('button', { name: 'Open navigation menu' });
    opener.focus();
    fireEvent.click(opener);

    const drawer = screen.getByRole('dialog', { name: 'HNU DASH navigation' });
    const close = within(drawer).getByRole('button', { name: 'Close navigation menu' });
    const last = within(drawer).getByRole('link', { name: 'Settings' });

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
