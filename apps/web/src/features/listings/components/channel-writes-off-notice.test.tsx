import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders, sampleConnection } from '../../../test/test-utils';
import type { Connection } from '../../connections';
import { ChannelWritesOffNotice } from './channel-writes-off-notice';

const connection = (overrides: Partial<Connection>): Connection => ({ ...sampleConnection, ...overrides });

describe('ChannelWritesOffNotice (#4775)', () => {
  afterEach(cleanup);

  it('should render nothing while every channel gets stock and prices', () => {
    renderWithProviders(
      <ChannelWritesOffNotice connections={[connection({ id: 'a', name: 'Allegro' })]} />
    );

    expect(screen.queryByTestId('channel-writes-off-notice')).not.toBeInTheDocument();
  });

  it('should name each channel with something switched off and link to its switches', () => {
    renderWithProviders(
      <ChannelWritesOffNotice
        connections={[
          connection({ id: 'a', name: 'Allegro', sendsStock: false }),
          connection({ id: 'b', name: 'Erli', sendsStock: false, sendsPrices: false }),
          connection({ id: 'c', name: 'Shop', sendsPrices: true }),
        ]}
      />
    );

    expect(screen.getByText(/Allegro: OpenLinker sends no stock\./)).toBeInTheDocument();
    expect(screen.getByText(/Erli: OpenLinker sends no stock and no prices\./)).toBeInTheDocument();
    expect(screen.queryByText(/Shop:/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Change' })[0]).toHaveAttribute(
      'href',
      '/connections/a#channel-writes'
    );
  });
});
