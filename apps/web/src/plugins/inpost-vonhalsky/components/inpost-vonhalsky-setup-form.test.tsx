/**
 * Tests for the InPost Von Halsky setup form: the create payload, the order
 * start that depends on the adapter, the test after the create and the
 * shipping hint.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { ConnectionTestResult } from '../../../features/connections';
import { createMockApiClient, renderWithProviders, sampleConnection } from '../../../test/test-utils';
import { VonHalskySetupForm } from './inpost-vonhalsky-setup-form';

const ORGANIZATION_ID = '0cd818aa-bd74-4094-bc91-14c520cfed62';
const PASSED: ConnectionTestResult = { success: true, status: 200, outcome: 'ok', message: 'OK', latencyMs: 90 };

const PAYLOAD = {
  name: 'My store',
  platformType: 'inpost-vonhalsky',
  adapterKey: 'inpost.vonhalsky.v1',
  credentials: { clientId: 'client-1', clientSecret: 'secret-1' },
  config: { environment: 'stage', organizationId: ORGANIZATION_ID },
};

const adapter = (supportedCapabilities: string[]): unknown => ({
  adapterKey: 'inpost.vonhalsky.v1',
  platformType: 'inpost-vonhalsky',
  supportedCapabilities,
  orderSyncStartModes: ['now', 'from', 'all'],
  orderWindowImport: true,
});

interface Setup {
  create: Mock;
  test: Mock;
}

function setup({
  capabilities = ['OfferManager'],
  testResult = PASSED,
  shipping = [],
  adapters = (): Promise<unknown> => Promise.resolve([adapter(capabilities)]),
}: {
  capabilities?: string[];
  testResult?: ConnectionTestResult;
  shipping?: unknown[] | Error;
  adapters?: () => Promise<unknown>;
} = {}): Setup {
  const create = vi.fn().mockResolvedValue({ ...sampleConnection, id: 'conn-vh', name: 'My store' });
  const test = vi.fn().mockResolvedValue(testResult);
  const list = vi.fn((filters?: { platformType?: string }) => {
    if (filters?.platformType !== 'inpost') return Promise.resolve([]);
    return shipping instanceof Error ? Promise.reject(shipping) : Promise.resolve(shipping);
  });
  renderWithProviders(<VonHalskySetupForm />, {
    apiClient: createMockApiClient({
      connections: { create, test, list: list as never },
      adapters: { list: vi.fn(adapters) as never },
    }),
  });
  return { create, test };
}

function type(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function fill(): void {
  type('Connection name', 'My store');
  type('Environment', 'stage');
  type('Client ID', ' client-1 ');
  type('Client secret', ' secret-1 ');
  type('Organization ID', ` ${ORGANIZATION_ID} `);
}

/** The submit waits for the adapter metadata. */
const submit = async (): Promise<void> => {
  const button = screen.getByRole('button', { name: 'Connect and test' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
};

afterEach(cleanup);

describe('VonHalskySetupForm', () => {
  it('should say which login method and permissions the application needs', () => {
    setup();
    expect(screen.getByText('Client credentials')).toBeInTheDocument();
    expect(screen.getByText(/api:categories:read, api:offers:read, api:offers:write, api:orders:read, api:orders:write/)).toBeInTheDocument();
    expect(screen.getByText(/It is not the first ID in the portal address/)).toBeInTheDocument();
  });

  it('should refuse an incomplete form without calling the API', async () => {
    const { create } = setup();
    type('Organization ID', '12345');
    await submit();
    expect((await screen.findAllByText('Enter the client secret')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Enter the whole Organization ID/).length).toBeGreaterThan(0);
    expect(create).not.toHaveBeenCalled();
  });

  it('should create the connection without naming capabilities, then test it', async () => {
    const { create, test } = setup();
    fill();
    await submit();
    expect(await screen.findByText('The connection works')).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith(PAYLOAD);
    expect(create.mock.calls[0][0]).not.toHaveProperty('enabledCapabilities');
    expect(test).toHaveBeenCalledWith('conn-vh');
  });

  describe('order start', () => {
    it('should not be asked while the adapter reads no orders', async () => {
      setup({ capabilities: ['OfferManager'] });
      // The shipping link needs an answered query, so the metadata had its turn too.
      await screen.findByRole('link', { name: /Connect InPost - shipping labels/ });
      expect(screen.queryByRole('radio')).toBeNull();
    });

    it('should be asked and sent once the adapter reads orders', async () => {
      const { create } = setup({ capabilities: ['OfferManager', 'OrderSource'] });
      const choices = await screen.findAllByRole('radio');
      fill();
      fireEvent.click(choices.find((choice) => (choice as HTMLInputElement).value === 'all') ?? choices[2]);
      await submit();
      await waitFor(() => expect(create).toHaveBeenCalledWith({ ...PAYLOAD, orderSyncStart: { mode: 'all' } }));
    });

    const REAL_CAPABILITIES = ['OfferManager', 'OrderSource', 'OrderCancelPreflight'];

    it('should offer every start mode that the adapter declares', async () => {
      setup({ capabilities: REAL_CAPABILITIES });
      const choices = await screen.findAllByRole('radio');
      expect(choices).toHaveLength(3);
      for (const choice of choices) expect(choice).not.toHaveAttribute('aria-disabled');
    });

    it('should send the newest orders first when the operator picks that', async () => {
      const { create } = setup({ capabilities: REAL_CAPABILITIES });
      fireEvent.click(await screen.findByRole('radio', { name: /Every order the shop has/ }));
      fireEvent.click(screen.getByRole('radio', { name: /Newest first/ }));
      fill();
      await submit();
      await waitFor(() =>
        expect(create).toHaveBeenCalledWith({
          ...PAYLOAD,
          orderSyncStart: { mode: 'all', order: 'newest-first' },
        }),
      );
    });

    it('should hold the submit until the adapter metadata answers', () => {
      setup({ adapters: () => new Promise(() => undefined) });
      expect(screen.getByRole('button', { name: 'Connect and test' })).toBeDisabled();
    });

    it('should say how orders start and still connect when the metadata cannot be read', async () => {
      const { create } = setup({ adapters: () => Promise.reject(new Error('boom')) });
      expect(await screen.findByText(/it will start with new orders only/)).toBeInTheDocument();
      fill();
      await submit();
      await waitFor(() => expect(create).toHaveBeenCalledWith(PAYLOAD));
    });
  });

  describe('failed test', () => {
    const failure = (result: Partial<ConnectionTestResult>): ConnectionTestResult => ({
      success: false,
      message: 'raw provider text',
      latencyMs: 5,
      ...result,
    });

    it.each([
      ['a wrong secret', failure({ outcome: 'unauthorized', status: 401 }), /refused the client ID or the client secret/],
      ['a wrong organization', failure({ outcome: 'misconfigured', status: 403 }), /no access to this organization/],
      [
        'a missing permission',
        failure({
          outcome: 'missing-permissions',
          status: 403,
          permissions: {
            missing: [{ code: 'api:orders:read', label: 'api:orders:read', access: 'read' }],
            optional: [],
            unchecked: [],
          },
        }),
        /does not have the permission api:orders:read/,
      ],
    ])('should say what to fix after %s and link to the settings', async (_name, testResult, advice) => {
      setup({ testResult });
      fill();
      await submit();
      expect(await screen.findByText(advice)).toBeInTheDocument();
      expect(screen.queryByText(/raw provider text/)).toBeNull();
      expect(screen.getByRole('link', { name: 'Open the connection settings' })).toHaveAttribute(
        'href',
        '/connections/conn-vh/edit',
      );
    });

    it('should test again on request', async () => {
      const { test } = setup({ testResult: failure({ outcome: 'timeout' }) });
      fill();
      await submit();
      await screen.findByText(/did not answer/);
      test.mockResolvedValue(PASSED);
      fireEvent.click(screen.getByRole('button', { name: 'Test again' }));
      expect(await screen.findByText('The connection works')).toBeInTheDocument();
      expect(screen.queryByText(/did not answer/)).toBeNull();
    });
  });

  describe('shipping hint', () => {
    const link = (): HTMLElement | null => screen.queryByRole('link', { name: /Connect InPost - shipping labels/ });

    it('should say the rule and link to the shipping setup when it is missing', async () => {
      setup();
      expect(screen.getByText(/an InPost label \(ShipX\) that carries the email of that order/)).toBeInTheDocument();
      await waitFor(() => expect(link()).toHaveAttribute('href', '/connections/new/inpost'));
      expect(link()).toHaveAttribute('target', '_blank');
    });

    it('should show no link when an InPost shipping connection exists', async () => {
      const { create } = setup({ shipping: [{ ...sampleConnection, id: 'shipx', platformType: 'inpost' }] });
      fill();
      await submit();
      await waitFor(() => expect(create).toHaveBeenCalled());
      await screen.findByText('The connection works');
      expect(link()).toBeNull();
    });

    it('should claim nothing about shipping connections when the list cannot be read', async () => {
      setup({ shipping: new Error('boom') });
      fill();
      await submit();
      await screen.findByText('The connection works');
      expect(screen.queryByText(/You do not have a connection for InPost labels/)).toBeNull();
    });
  });
});
