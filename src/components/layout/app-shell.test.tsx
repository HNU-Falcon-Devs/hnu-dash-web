import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { Providers } from '@/components/providers';
import { AppShell } from './app-shell';
import { Navigation } from './navigation';
import { WorkspaceView } from './workspace-view';

describe('workspace navigation shell', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('shows administrative entry points only for the verified administrator projection', () => {
    const identity = {actor:'00000000-0000-4000-8000-000000000001',student:null,platformAdmin:true,affiliations:[]};
    const scene=(admin:boolean)=><><WorkspaceView identity={{...identity,platformAdmin:admin}} schedule={{events:[],unavailable:[]}}/>
      <Navigation identity={{...identity,platformAdmin:admin}} activePath="/roster/import" close={()=>{}}/></>;
    const view=render(scene(true));
    expect(screen.getByRole('heading',{name:'Administration',level:2})).toBeVisible();
    const nav=screen.getByRole('navigation',{name:'Primary navigation'});
    expect(within(nav).getByRole('link',{name:'Institutional roster'})).toHaveAttribute('aria-current','page');
    expect(screen.getAllByRole('link',{name:/Institutional roster/})).toHaveLength(2);
    view.rerender(scene(false));
    expect(screen.queryByRole('link',{name:/Institutional roster/})).toBeNull();
  });

  it('renders a persistent collapsible desktop sidebar with supported common routes', () => {
    render(<Providers><AppShell activePath="/events" /></Providers>);
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(within(nav).getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Home', '/'], ['Events', '/events'], ['My attendance', '/attendance'], ['Organizations', '/organizations'], ['Settings', '/settings'],
    ]);
    expect(within(nav).getByRole('link', { name: 'Events' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');

    const toggle = screen.getByRole('button', { name: 'Collapse sidebar' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute('aria-expanded', 'false');
    expect(nav).toHaveAttribute('data-collapsed', 'true');
    expect(window.localStorage.getItem('dash:sidebar-collapsed')).toBe('1');
  });

  it('renders ordinary product chrome without a redundant closed-alpha banner', () => {
    render(<Providers><AppShell activePath="/events"><h2>Events</h2></AppShell></Providers>);
    expect(screen.queryByText(/Closed alpha/)).not.toBeInTheDocument();
  });

  it('focuses the mobile drawer, closes with Escape, and restores focus to the opener', () => {
    render(<Providers><AppShell /></Providers>);
    const opener = screen.getByRole('button', { name: 'Open navigation menu' });
    opener.focus();
    fireEvent.click(opener);

    const drawer = screen.getByRole('dialog', { name: 'HNU DASH navigation' });
    expect(opener).toHaveAttribute('aria-expanded', 'true');
    expect(within(drawer).getByRole('button', { name: 'Close navigation menu' })).toHaveFocus();
    expect(within(drawer).getByRole('navigation', { name: 'Primary navigation' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'HNU DASH navigation' })).not.toBeInTheDocument();
    expect(opener).toHaveAttribute('aria-expanded', 'false');
    expect(opener).toHaveFocus();
  });

  it('contains focus while mobile drawer is open and restores it after closing with the drawer button', () => {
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
