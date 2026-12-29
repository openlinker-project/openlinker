/**
 * ShoperStructuredSection tests (#3644, #3702)
 *
 * The section is the plugin's single edit-connection slot, so it must carry
 * BOTH the webhook callback URL and the order defaults. A merge once dropped the
 * second one silently, which is what the last test pins.
 *
 * @module plugins/shoper/components
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- test harness wraps RHF with a flexible form type */
import type { ReactElement } from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, sampleConnection } from '../../../test/test-utils';
import type { Connection } from '../../../features/connections';
import { ShoperStructuredSection, ShoperWebhooksBadge } from './shoper-structured-section';

vi.mock('../../../features/mappings', () => ({
  useMappingOptions: () => ({
    isLoading: false,
    errors: {},
    refetch: () => undefined,
    options: {
      prestashopCarriers: [],
      prestashopPaymentModules: [],
      prestashopOrderStatuses: [],
    },
  }),
}));

function Harness({
  caps,
  value = 'https://api.shop.example',
  config = { openlinkerCallbackBaseUrl: 'https://api.shop.example' },
}: {
  caps: string[];
  value?: string;
  config?: Record<string, unknown>;
}): ReactElement {
  const form = useForm<any>({
    defaultValues: {
      openlinkerCallbackBaseUrl: value,
      shoperShippingId: '',
      shoperPaymentId: '',
      shoperStatusId: '',
    },
  });
  return (
    <ShoperStructuredSection
      connection={
        { ...sampleConnection, id: 'shoper_1', platformType: 'shoper', enabledCapabilities: caps, config } as Connection
      }
      form={form}
      configIsParseable
      syncStructuredToJson={vi.fn()}
    />
  );
}

afterEach(cleanup);

describe('ShoperStructuredSection', () => {
  it('should render the callback URL and, for a shop that receives orders, the defaults', () => {
    renderWithProviders(<Harness caps={['OrderSource', 'OrderProcessorManager']} />);

    expect(screen.getByLabelText('OpenLinker API address')).toBeTruthy();
    expect(screen.getByLabelText(/default delivery method/i)).toBeTruthy();
    expect(screen.getByLabelText(/default payment method/i)).toBeTruthy();
    expect(screen.getByLabelText(/default order status/i)).toBeTruthy();
    expect(screen.queryByText('Nothing here uses webhooks')).toBeNull();
  });

  it('should not warn when only Product master is on, since product webhooks use it', () => {
    renderWithProviders(<Harness caps={['ProductMaster']} />);

    expect(screen.queryByText('Nothing here uses webhooks')).toBeNull();
    expect(screen.getByText(/only when the Order destination role is on/i)).toBeTruthy();
  });

  it('should say whether webhooks are set up beside the section heading', () => {
    renderWithProviders(<ShoperWebhooksBadge connection={{ ...sampleConnection, config: { webhooksConfigured: true } }} />);
    expect(screen.getByText('Webhooks on')).toBeTruthy();
    cleanup();
    renderWithProviders(<ShoperWebhooksBadge connection={{ ...sampleConnection, config: {} }} />);
    expect(screen.getByText('Webhooks off')).toBeTruthy();
  });

  it('should warn when neither Order source nor Product master is on', () => {
    renderWithProviders(<Harness caps={['InventoryMaster']} />);

    expect(screen.getByText('Nothing here uses webhooks')).toBeTruthy();
  });

  it('should keep the callback URL folded and show the saved host when it is saved (#4451)', () => {
    renderWithProviders(<Harness caps={['OrderSource']} />);

    const head = screen.getByRole('button', { name: /OL callback URL/ });
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(head.textContent).toContain('api.shop.example');
  });

  it('should open the callback fold by itself when the address is empty', () => {
    renderWithProviders(<Harness caps={['OrderSource']} value="" config={{}} />);

    expect(screen.getByRole('button', { name: /OL callback URL/ }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/empty address removes the key/)).toBeTruthy();
  });

  it('should mark a pre-filled default as unsaved and show the webhook endpoint', () => {
    renderWithProviders(<Harness caps={['OrderSource']} value="https://api.ol.example" config={{}} />);

    const head = screen.getByRole('button', { name: /OL callback URL/ });
    expect(head.textContent).toContain('unsaved');
    fireEvent.click(head);
    expect(screen.getByText(/It will be saved with the form/)).toBeTruthy();
    expect(screen.getByText('POST https://api.ol.example/webhooks/shoper/shoper_1')).toBeTruthy();
  });
});
