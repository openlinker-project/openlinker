import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EnvironmentBadge, getEnvironmentMeta } from './environment-badge';

describe('getEnvironmentMeta', () => {
  it('normalizes common environment labels', () => {
    expect(getEnvironmentMeta('development')).toEqual({
      label: 'Dev',
      shortLabel: 'Dev',
      accessibleLabel: 'Development',
      tone: 'info',
    });

    expect(getEnvironmentMeta('production')).toEqual({
      label: 'Production',
      shortLabel: 'Prod',
      tone: 'success',
    });

    expect(getEnvironmentMeta('demo')).toEqual({
      label: 'Demo',
      shortLabel: 'Demo',
      tone: 'review',
    });
  });

  it('humanizes custom environments', () => {
    expect(getEnvironmentMeta('integration_lab')).toEqual({
      label: 'Integration Lab',
      shortLabel: 'Inte',
      tone: 'neutral',
    });
  });
});

describe('EnvironmentBadge', () => {
  it('shows "Dev" but announces the full environment name', () => {
    render(<EnvironmentBadge appEnv="development" version="1.4.0" />);

    expect(screen.getByLabelText('Environment Development, version 1.4.0')).toHaveTextContent(
      'Dev'
    );
  });

  it('renders the environment name with the release version in a reveal clip', () => {
    render(<EnvironmentBadge appEnv="production" version="1.4.0" />);

    expect(screen.getByText('Production')).toBeInTheDocument();
    expect(screen.getByText('v1.4.0')).toBeInTheDocument();
    expect(screen.getByLabelText('Environment Production, version 1.4.0')).toHaveClass(
      'context-chip--success',
    );
  });

  it('renders the compact short label with the version', () => {
    render(<EnvironmentBadge appEnv="production" compact version="1.4.0" />);

    expect(screen.getByText('Prod')).toBeInTheDocument();
    expect(screen.getByText('v1.4.0')).toBeInTheDocument();
  });

  it('gives the labelled badge a role and a title carrying the version', () => {
    render(<EnvironmentBadge appEnv="production" version="1.4.0" />);

    const badge = screen.getByRole('img', { name: 'Environment Production, version 1.4.0' });
    expect(badge).toHaveAttribute('title', 'Environment Production, version 1.4.0');
  });

  it('omits the version line when no version is available', () => {
    render(<EnvironmentBadge appEnv="production" version="" />);

    expect(screen.getByText('Production')).toBeInTheDocument();
    expect(screen.queryByText(/^v/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Environment Production')).toBeInTheDocument();
  });

  it('makes the badge focusable only when a version can be revealed', () => {
    const { rerender } = render(<EnvironmentBadge appEnv="production" version="1.4.0" />);
    const badge = screen.getByLabelText('Environment Production, version 1.4.0');

    expect(badge).toHaveAttribute('tabindex', '0');
    expect(badge).toHaveClass('environment-badge--reveal');

    rerender(<EnvironmentBadge appEnv="production" version="" />);
    const bare = screen.getByLabelText('Environment Production');

    expect(bare).not.toHaveAttribute('tabindex');
    expect(bare).not.toHaveClass('environment-badge--reveal');
  });
});
