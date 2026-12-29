/**
 * `OrderDestinationRoutingBadge` unit tests (#2703 / #2704, #4531).
 *
 * ONE component renders the row on desktop and the card on mobile, so what is
 * asserted here is what both surfaces show. A neutral decision is a quiet
 * badge; a fault is a warning mark whose popover explains it.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DestinationRoutingBlockReasonValues } from '../api/orders.types';
import { getMessages } from '../../../shared/i18n';
import { createMockApiClient, renderWithProviders, sampleConnection } from '../../../test/test-utils';
import { DESTINATION_ROUTING_ATTENTION_REASONS } from '../lib/destination-routing';
import { OrderDestinationRoutingBadge } from './order-destination-routing-badge';

// The providers render their own nodes, so emptiness is asserted on what this component draws.
const RENDERED = '.order-destination-routing-badge, .order-destination-routing-warning';

const DESTINATION_ROUTING_REASON_COPY = getMessages('orders').destinationRouting.reasons;

afterEach(cleanup);

describe('OrderDestinationRoutingBadge (#2703)', () => {
  it('should name every declared reason, as a badge label or as the warning mark', () => {
    // The loop iterates the vocabulary the badge reads, so an empty list would
    // pass while asserting nothing - pinning the count makes it a real claim.
    expect(DestinationRoutingBlockReasonValues.length).toBeGreaterThan(0);

    for (const reason of DestinationRoutingBlockReasonValues) {
      const { unmount } = renderWithProviders(<OrderDestinationRoutingBadge reason={reason} />);
      const label = DESTINATION_ROUTING_REASON_COPY[reason].label;
      if (DESTINATION_ROUTING_ATTENTION_REASONS.includes(reason)) {
        expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
      } else {
        expect(screen.getByText(label)).toBeInTheDocument();
      }
      unmount();
    }
  });

  it('should carry a neutral reason hint as a title AND for a screen reader', () => {
    const reason = 'routed-to-no-destination';
    const { container } = renderWithProviders(<OrderDestinationRoutingBadge reason={reason} />);

    expect(container.querySelector('.order-destination-routing-badge')).toHaveAttribute(
      'title',
      DESTINATION_ROUTING_REASON_COPY[reason].hint
    );
    expect(container.querySelector('.sr-only')?.textContent).toContain(
      DESTINATION_ROUTING_REASON_COPY[reason].hint
    );
  });

  it('should render a fault as a warning badge with its mark, and as the bare mark in the warnings column', () => {
    expect(DESTINATION_ROUTING_ATTENTION_REASONS).not.toContain('routed-to-no-destination');
    expect(DESTINATION_ROUTING_ATTENTION_REASONS.length).toBeGreaterThan(0);

    for (const reason of DESTINATION_ROUTING_ATTENTION_REASONS) {
      const full = renderWithProviders(<OrderDestinationRoutingBadge reason={reason} />);
      expect(full.container.querySelector('.order-destination-routing-warning')).not.toBeNull();
      expect(full.container.querySelector('[class*="status-badge"]')).not.toBeNull();
      full.unmount();

      const mark = renderWithProviders(<OrderDestinationRoutingBadge reason={reason} display="mark" />);
      expect(mark.container.querySelector('.order-destination-routing-warning')).not.toBeNull();
      expect(mark.container.querySelector('[class*="status-badge"]')).toBeNull();
      mark.unmount();

      // The table's Status column leaves the fault to the warnings column.
      const neutral = renderWithProviders(<OrderDestinationRoutingBadge reason={reason} display="neutral" />);
      expect(neutral.container.querySelector(RENDERED)).toBeNull();
      neutral.unmount();
    }
  });

  it('should keep a neutral decision out of the warnings column', () => {
    const { container } = renderWithProviders(
      <OrderDestinationRoutingBadge reason="routed-to-no-destination" display="mark" />
    );
    expect(container.querySelector(RENDERED)).toBeNull();
  });

  it('should list only switched-off destination shops other than the source in the popover', async () => {
    const list = vi.fn().mockResolvedValue([
      { ...sampleConnection, id: 'dest-off', name: 'Shop off', status: 'disabled', enabledCapabilities: ['OrderProcessorManager'] },
      { ...sampleConnection, id: 'dest-on', name: 'Shop on', status: 'active', enabledCapabilities: ['OrderProcessorManager'] },
      { ...sampleConnection, id: 'source', name: 'The source', status: 'disabled', enabledCapabilities: ['OrderProcessorManager'] },
      { ...sampleConnection, id: 'other', name: 'Not a destination', status: 'disabled', enabledCapabilities: ['OrderSource'] },
    ]);
    renderWithProviders(
      <OrderDestinationRoutingBadge reason="no-active-destination" sourceConnectionId="source" />,
      { apiClient: createMockApiClient({ connections: { list } }) }
    );

    await waitFor(() => expect(list).toHaveBeenCalled());
    await userEvent.click(
      screen.getByRole('button', { name: DESTINATION_ROUTING_REASON_COPY['no-active-destination'].label })
    );

    expect(await screen.findByRole('link', { name: 'Shop off' })).toHaveAttribute('href', '/connections/dest-off');
    expect(screen.queryByRole('link', { name: 'Shop on' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'The source' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Not a destination' })).toBeNull();
  });

  it('should render nothing for an absent reason', () => {
    for (const reason of [null, undefined, '']) {
      const { container, unmount } = renderWithProviders(<OrderDestinationRoutingBadge reason={reason} />);
      expect(container.querySelector(RENDERED)).toBeNull();
      unmount();
    }
  });

  it('should render nothing for a reason this build does not recognise', () => {
    // A value written by a newer release and then rolled back must not become a
    // confident wrong label.
    const { container } = renderWithProviders(<OrderDestinationRoutingBadge reason="from-the-future" />);
    expect(container.querySelector(RENDERED)).toBeNull();
  });
});
