import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Badge } from './badge';

describe('Badge', () => {
  it.each([
    ['success', 'success'], ['info', 'info'], ['warning', 'warning'], ['danger', 'error'],
  ] as const)('pairs %s status colors while keeping the label', (variant, token) => {
    render(<Badge variant={variant} dot>Evidence state</Badge>);
    expect(screen.getByText('Evidence state')).toHaveClass('bg-dash-' + token + '-bg', 'text-dash-' + token + '-fg');
  });

  it('renders presentational content with optional status decoration', () => {
    render(<Badge variant="primary" dot>Foundation</Badge>);
    const badge = screen.getByText('Foundation');
    expect(badge).toBeInTheDocument();
    expect(badge.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
  });
});
