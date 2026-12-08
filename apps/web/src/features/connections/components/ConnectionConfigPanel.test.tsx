import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { ConnectionConfigPanel } from './ConnectionConfigPanel';

describe('ConnectionConfigPanel', () => {
  afterEach(cleanup);

  it('renders config JSON when config has keys', () => {
    const config = { baseUrl: 'https://example.com', apiKey: 'test' };
    renderWithProviders(<ConnectionConfigPanel config={config} />);

    expect(screen.getByRole('heading', { name: 'Saved configuration' })).toBeInTheDocument();
    expect(screen.getByText(/example\.com/)).toBeInTheDocument();
    expect(screen.getByText('2 keys')).toBeInTheDocument();
    // The shared raw-payload panel, so the config can be copied and folded like any payload.
    expect(screen.getByRole('button', { name: 'Copy payload' })).toBeInTheDocument();
  });

  it('shows empty message when config is empty', () => {
    renderWithProviders(<ConnectionConfigPanel config={{}} />);

    expect(screen.getByText('No configuration values set.')).toBeInTheDocument();
    expect(screen.getByText('0 keys')).toBeInTheDocument();
  });

  it('renders no editable form controls or save action (read-only for every session, including demo viewers)', () => {
    const config = { baseUrl: 'https://example.com', apiKey: 'test' };
    const { container } = renderWithProviders(<ConnectionConfigPanel config={config} />);

    expect(container.querySelector('input')).toBeNull();
    expect(container.querySelector('textarea')).toBeNull();
    expect(container.querySelector('select')).toBeNull();
    expect(container.querySelector('form')).toBeNull();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
  });

  it('should link to the settings when an edit path is given', () => {
    renderWithProviders(<ConnectionConfigPanel config={{ a: 1 }} editPath="/connections/c1/edit" />);

    expect(screen.getByRole('link', { name: 'Open settings' })).toHaveAttribute(
      'href',
      '/connections/c1/edit',
    );
  });

});
