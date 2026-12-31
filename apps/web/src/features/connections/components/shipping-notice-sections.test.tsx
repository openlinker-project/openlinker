/**
 * Shipping-notice sections for a channel that finds the parcel by itself (#4692)
 *
 * @module features/connections/components
 */
import { screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';
import { getMessages, interpolate } from '../../../shared/i18n';
import { renderWithProviders, sampleConnection } from '../../../test/test-utils';
import type { Connection } from '../api/connections.types';
import { CarrierNoticeSection } from './carrier-notice-section';
import type { EditConnectionFormValues } from './edit-connection.schema';
import { ShippingNoticeTimingSection } from './shipping-notice-timing-section';

const copy = getMessages('connections').shippingNoticeSection;
const inpostStore: Connection = { ...sampleConnection, id: 'store', name: 'Store', platformType: 'inpost-vonhalsky' };
const woo: Connection = { ...sampleConnection, id: 'woo', name: 'Woo', platformType: 'woocommerce' };

function Timing({ connection }: { connection: Connection }): ReactElement {
  const form = useForm<EditConnectionFormValues>();
  return (
    <ShippingNoticeTimingSection
      connection={connection}
      form={form}
      configIsParseable
      alsoCarrier={false}
      syncTrackingNoticeMomentToJson={vi.fn()}
      syncStructuredToJson={vi.fn()}
    />
  );
}

describe('shipping-notice sections', () => {
  it('should offer no moment for a channel that finds the parcel by itself', () => {
    renderWithProviders(<Timing connection={inpostStore} />);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(
      screen.getByText('InPost learns about the parcel from the label. OpenLinker does not send the tracking number.'),
    ).toBeInTheDocument();
  });

  it('should keep both moments for every other channel', () => {
    renderWithProviders(<Timing connection={woo} />);
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByText(interpolate(copy.effectLead, { channel: 'WooCommerce' }))).toBeInTheDocument();
  });

  it('should not list a moment for such a channel on the carrier page', () => {
    renderWithProviders(
      <CarrierNoticeSection connection={sampleConnection} allConnections={[inpostStore, woo]} />,
    );
    expect(screen.getByText(copy.carrier.fromLabel)).toBeInTheDocument();
    expect(screen.getAllByText(copy.carrier.moments['on-handover'])).toHaveLength(1);
  });
});
