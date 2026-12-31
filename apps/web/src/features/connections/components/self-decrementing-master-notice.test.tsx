import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders, sampleConnection } from '../../../test/test-utils';
import type { Connection } from '../api/connections.types';
import { SelfDecrementingMasterNotice } from './self-decrementing-master-notice';

const base = (overrides: Partial<Connection> = {}): Connection => ({
  ...sampleConnection,
  name: 'Base',
  decrementsStockForOwnOrders: true,
  ...overrides,
});

describe('SelfDecrementingMasterNotice (#4775)', () => {
  afterEach(cleanup);

  it('should warn to keep packing in OpenLinker off while such a master serves channels', () => {
    renderWithProviders(<SelfDecrementingMasterNotice connection={base()} omsRoutingOn={false} />);

    expect(screen.getByTestId('self-decrementing-master-notice')).toHaveTextContent(
      'Base takes units off its own stock for the orders it pulls'
    );
  });

  it('should say units come off twice when packing in OpenLinker is already on', () => {
    renderWithProviders(<SelfDecrementingMasterNotice connection={base()} omsRoutingOn />);

    expect(screen.getByTestId('self-decrementing-master-notice')).toHaveTextContent(
      'Base and OpenLinker both take units off'
    );
  });

  it.each([
    ['the adapter does not declare it', base({ decrementsStockForOwnOrders: false })],
    ['the connection is disabled', base({ status: 'disabled' })],
    ['it holds neither catalogue nor stock', base({ enabledCapabilities: ['OrderSource'] })],
  ])('should render nothing when %s', (_label, connection) => {
    renderWithProviders(<SelfDecrementingMasterNotice connection={connection} omsRoutingOn />);

    expect(screen.queryByTestId('self-decrementing-master-notice')).not.toBeInTheDocument();
  });
});
