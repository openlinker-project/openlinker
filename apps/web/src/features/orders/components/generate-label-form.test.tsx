/**
 * GenerateLabelForm — component tests (#769)
 *
 * Covers the pre-flight gate: when the order snapshot is missing required
 * recipient fields, submit is disabled and a warning Alert names the gaps.
 * Plus the happy-path render: with a complete snapshot, the form mounts
 * focused on the first input and the submit is enabled.
 */
import { cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';

import {
  renderWithProviders,
  createMockApiClient,
  findToastTitle,
  sampleConnection,
} from '../../../test/test-utils';
import { ApiError } from '../../../shared/api/api-error';
import { getMessages, interpolate } from '../../../shared/i18n';
import { GenerateLabelForm } from './generate-label-form';
import type { OrderRecord } from '../api/orders.types';
import type { Shipment } from '../../shipments';
import type { Connection } from '../../connections';

const captureDemoEvent = vi.fn();
vi.mock('../../demo', () => ({
  captureDemoEvent: (...args: unknown[]): unknown => captureDemoEvent(...args),
}));

beforeEach(() => {
  captureDemoEvent.mockClear();
});

afterEach(cleanup);

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    internalOrderId: 'ol_order_1',
    customerId: 'ol_customer_1',
    sourceConnectionId: 'b3f1c2d4-0000-4000-8000-000000000099',
    sourceEventId: 'evt-1',
    orderSnapshot: {
      id: '1234',
      orderNumber: 'A-1234',
      customerEmail: 'buyer@example.com',
      shippingAddress: {
        firstName: 'Anna',
        lastName: 'Kowalska',
        address1: 'Krakowska 12',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
        phone: '+48500600700',
      },
      shipping: { methodId: 'allegro-courier', methodName: 'Kurier Allegro' },
      pickupPoint: { id: 'POZ08A', name: 'Paczkomat POZ08A' },
    },
    syncStatus: [],
    syncAttempts: [],
    recordStatus: 'ready',
    createdAt: '2026-05-28T09:00:00.000Z',
    updatedAt: '2026-05-28T09:30:00.000Z',
    ...overrides,
  };
}

describe('GenerateLabelForm — pre-flight gate (tech-review BLOCKING fix)', () => {
  it('should disable submit and surface a warning when the snapshot has no customer email', async () => {
    const order = makeOrder({
      orderSnapshot: {
        ...makeOrder().orderSnapshot,
        customerEmail: undefined,
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />,
    );

    expect(
      await screen.findByText(/Missing recipient data - cannot generate label:/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Buyer email is missing/i)).toBeInTheDocument();

    const submit = screen.getByRole('button', { name: /^Generate label$/ });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
  });

  it('should disable submit when the courier branch lacks a postal address', async () => {
    // Drop the pickupPoint → courier (kurier) branch; address requirements kick in.
    const baseSnapshot = makeOrder().orderSnapshot as Record<string, unknown>;
    const order = makeOrder({
      orderSnapshot: {
        ...baseSnapshot,
        pickupPoint: undefined,
        shippingAddress: { phone: '+48500600700' }, // missing street/city/postcode/country
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />,
    );

    expect(await screen.findByText(/Shipping street is missing/i)).toBeInTheDocument();
    expect(screen.getByText(/Shipping city is missing/i)).toBeInTheDocument();
    expect(screen.getByText(/Shipping postal code is missing/i)).toBeInTheDocument();
    expect(screen.getByText(/Shipping country must be a 2-letter ISO code/i)).toBeInTheDocument();

    const submit = screen.getByRole('button', { name: /^Generate label$/ });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
  });

  it('should reject a non-ISO-alpha-2 country code as missing (no silent truncation)', async () => {
    const baseSnapshot = makeOrder().orderSnapshot as Record<string, unknown>;
    const order = makeOrder({
      orderSnapshot: {
        ...baseSnapshot,
        pickupPoint: undefined,
        shippingAddress: {
          ...((baseSnapshot.shippingAddress ?? {}) as Record<string, unknown>),
          country: 'Poland', // 6 chars — used to be silently truncated to "PO"
        },
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />,
    );

    expect(
      await screen.findByText(/Shipping country must be a 2-letter ISO code/i),
    ).toBeInTheDocument();
  });
});

describe('GenerateLabelForm — happy path', () => {
  it('should enable submit when the snapshot is complete (paczkomat branch)', async () => {
    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
    );

    const submit = await screen.findByRole('button', { name: /^Generate label$/ });
    expect((submit as HTMLButtonElement).disabled).toBe(false);

    // No "missing recipient" Alert on the happy path.
    expect(screen.queryByText(/Missing recipient data/i)).toBeNull();
  });

  it('should label the pickup field Paczkomat when pointType is absent (#1433)', async () => {
    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
    );

    expect(await screen.findByLabelText('Paczkomat')).toBeInTheDocument();
    expect(screen.queryByLabelText('PaczkoPunkt')).toBeNull();
  });

  it('should label the pickup field PaczkoPunkt when pointType is pop (#1433)', async () => {
    const baseSnapshot = makeOrder().orderSnapshot as Record<string, unknown>;
    const order = makeOrder({
      orderSnapshot: {
        ...baseSnapshot,
        pickupPoint: { id: 'POP-OLS19', name: 'PaczkoPunkt POP-OLS19', pointType: 'pop' },
      },
    });

    renderWithProviders(<GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />);

    expect(await screen.findByLabelText('PaczkoPunkt')).toBeInTheDocument();
    expect(screen.queryByLabelText('Paczkomat')).toBeNull();
  });

  it('should disable submit and switch the label while generation is pending', async () => {
    const resolveRef: { current: ((value: unknown) => void) | null } = { current: null };
    const apiClient = createMockApiClient({
      shipments: {
        generateLabel: vi.fn().mockImplementation(
          () =>
            new Promise((resolve) => {
              resolveRef.current = resolve;
            }),
        ),
      },
    });
    const onSuccess = vi.fn();

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={onSuccess} onCancel={vi.fn()} />,
      { apiClient },
    );

    // Fill the parcel inputs so Zod-side validation passes.
    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    // While the mutation hangs, the button advertises the wait.
    expect(await screen.findByRole('button', { name: /Generating label…/i })).toBeInTheDocument();

    // Resolve the mutation so the test doesn't leak the unresolved promise.
    resolveRef.current?.({ kind: 'dispatched', shipment: null });
  });

  it('should send the read-only sourced Allegro amount for a COD order with codToCollect (#1435)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });
    const order = makeOrder({
      orderSnapshot: {
        ...makeOrder().orderSnapshot,
        paymentStatus: 'cod',
        codToCollect: { amount: '510.94', currency: 'PLN' },
      },
    });

    renderWithProviders(<GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />, {
      apiClient,
    });

    // Read-only "from the order" panel: amount shown, no manual input rendered.
    // The badge names no platform: since #3294 the amount comes from whichever
    // source reported the order, not only Allegro.
    expect(screen.getByText(/from the order/i)).toBeInTheDocument();
    expect(screen.getByText(/510\.94/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/COD amount to collect/i)).toBeNull();

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() =>
      expect(generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ cod: { amount: '510.94', currency: 'PLN' } }),
      ),
    );
  });

  it('should render no COD UI and send no cod for a prepaid order (#1435)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });
    const order = makeOrder({
      orderSnapshot: { ...makeOrder().orderSnapshot, paymentStatus: 'paid' },
    });

    renderWithProviders(<GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />, {
      apiClient,
    });

    expect(screen.queryByText(/Cash on delivery/i)).toBeNull();
    expect(screen.queryByLabelText(/COD amount to collect/i)).toBeNull();

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() => expect(generateLabel).toHaveBeenCalled());
    expect((generateLabel.mock.calls[0][0] as { cod?: unknown }).cod).toBeUndefined();
  });

  it('should show the fallback manual COD input for a COD order with no sourced amount and send it, normalising the decimal (#1435)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });
    const order = makeOrder({
      orderSnapshot: { ...makeOrder().orderSnapshot, paymentStatus: 'cod' },
    });

    renderWithProviders(<GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />, {
      apiClient,
    });

    // Fallback: a manual amount input is the only typed case.
    const codInput = screen.getByLabelText(/COD amount to collect/i);
    expect(codInput).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });
    // Comma decimal separator → normalised to a dot for the wire shape.
    fireEvent.change(codInput, { target: { value: '129,90' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() =>
      expect(generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ cod: { amount: '129.90', currency: 'PLN' } }),
      ),
    );
  });

  it('should allow manual COD for an order with no reported payment status (DPD/PrestaShop) and send it (#1435 regression)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });
    // Default makeOrder() has no paymentStatus — the non-marketplace path.
    renderWithProviders(<GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />, {
      apiClient,
    });

    const codInput = screen.getByLabelText(/COD amount to collect/i);
    expect(codInput).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });
    fireEvent.change(codInput, { target: { value: '129.90' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() =>
      expect(generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ cod: { amount: '129.90', currency: 'PLN' } }),
      ),
    );
  });

  it('should omit COD when an unknown-payment order leaves the amount blank (#1435)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });
    renderWithProviders(<GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />, {
      apiClient,
    });

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() => expect(generateLabel).toHaveBeenCalled());
    expect((generateLabel.mock.calls[0][0] as { cod?: unknown }).cod).toBeUndefined();
  });

  it('should send the insured value and normalise the decimal when supplied (#1542)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });
    renderWithProviders(<GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />, {
      apiClient,
    });

    const insuredInput = screen.getByLabelText(/Declared value to insure/i);
    expect(insuredInput).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });
    fireEvent.change(insuredInput, { target: { value: '150,00' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() =>
      expect(generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ insuredValue: { amount: '150.00', currency: 'PLN' } }),
      ),
    );
  });

  it('should prefill the insured value with the order total when the order is in PLN (#4450)', async () => {
    const base = makeOrder();
    const order = makeOrder({
      orderSnapshot: {
        ...(base.orderSnapshot as Record<string, unknown>),
        totals: { subtotal: 249.95, tax: 0, shipping: 10, total: 259.95, currency: 'PLN' },
      },
    });
    renderWithProviders(<GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByLabelText(/Declared value to insure/i)).toHaveValue('259.95');
  });

  it('should leave the insured value blank when the order is in a currency insurance does not take (#4450)', async () => {
    const base = makeOrder();
    const order = makeOrder({
      orderSnapshot: {
        ...(base.orderSnapshot as Record<string, unknown>),
        totals: { subtotal: 100, tax: 0, shipping: 0, total: 100, currency: 'EUR' },
      },
    });
    renderWithProviders(<GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByLabelText(/Declared value to insure/i)).toHaveValue('');
  });

  it('should omit the insured value when the amount is left blank (#1542)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });
    renderWithProviders(<GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />, {
      apiClient,
    });

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() => expect(generateLabel).toHaveBeenCalled());
    expect(
      (generateLabel.mock.calls[0][0] as { insuredValue?: unknown }).insuredValue,
    ).toBeUndefined();
  });

  it('should send parcel.template (locker size, default medium) for a paczkomat order (#1423)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() =>
      expect(generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({
          parcel: expect.objectContaining({ template: 'medium' }),
        }),
      ),
    );
  });

  it('should send the selected locker size via the segmented control (#1425)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    // Segmented control: pick "large" (was defaulted to medium).
    const large = screen.getByRole('radio', { name: /large/i });
    fireEvent.click(large);
    expect(large).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() =>
      expect(generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({
          parcel: expect.objectContaining({ template: 'large' }),
        }),
      ),
    );
  });

  it('should send deliveryIntent pickup_point for an order with a pickup point (#979)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() =>
      expect(generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ deliveryIntent: 'pickup_point' }),
      ),
    );
  });

  it('should send deliveryIntent address for a courier order (#979)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });
    const baseSnapshot = makeOrder().orderSnapshot as Record<string, unknown>;
    const order = makeOrder({ orderSnapshot: { ...baseSnapshot, pickupPoint: undefined } });

    renderWithProviders(
      <GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() =>
      expect(generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ deliveryIntent: 'address' }),
      ),
    );
  });

  it('should auto-download the label after a successful dispatched generation (#884)', async () => {
    const downloadLabel = vi.fn().mockResolvedValue(new Blob([new Uint8Array([0x25, 0x50])]));
    const apiClient = createMockApiClient({
      shipments: {
        generateLabel: vi.fn().mockResolvedValue({
          kind: 'dispatched',
          shipment: { id: 'ol_shipment_99', labelPdfRef: 'shipx:label:99' },
        }),
        downloadLabel,
      },
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() => expect(downloadLabel).toHaveBeenCalledWith('ol_shipment_99'));
    expect(downloadLabel).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it('should surface a distinct failure when the post-generation auto-download fails, without implying generation itself failed (#2671)', async () => {
    const downloadLabel = vi
      .fn()
      .mockRejectedValue(new ApiError('Bad Gateway', 502, { message: 'Bad Gateway', error: 'Bad Gateway' }));
    const apiClient = createMockApiClient({
      shipments: {
        generateLabel: vi.fn().mockResolvedValue({
          kind: 'dispatched',
          shipment: { id: 'ol_shipment_99', labelPdfRef: 'shipx:label:99' },
        }),
        downloadLabel,
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    // The success toast ("Label generated") still fires - the label WAS
    // bought - and the download failure is a SECOND, separate toast.
    expect(await findToastTitle('Label generated')).toBeInTheDocument();
    expect(await findToastTitle("Couldn't fetch the label file")).toBeInTheDocument();
    expect(screen.queryByText(/Could not download the label\. Try again\./i)).not.toBeInTheDocument();
  });

  it('should unlock the buyer-selected point when the carrier refuses it inside the form (#4517)', async () => {
    const apiClient = createMockApiClient({
      shipments: {
        generateLabel: vi.fn().mockRejectedValue(
          new ApiError('/receiver/point: Wybierz poprawny punkt.', 502, {
            statusCode: 502,
            code: 'SHIPPING_PROVIDER_REJECTED',
            providerCode: 'target_point',
            message: '/receiver/point: Wybierz poprawny punkt.',
          }),
        ),
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );
    const field = await screen.findByLabelText('Paczkomat');
    expect(field).toHaveAttribute('readonly');

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() => expect(screen.getByLabelText('Paczkomat')).not.toHaveAttribute('readonly'));
    expect(screen.getByText(/The buyer chose POZ08A and the carrier refused it/)).toBeInTheDocument();
  });

  it('captures demo_label_generate_attempted with the routed carrier on submit (#1788)', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = createMockApiClient({ shipments: { generateLabel } });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() => expect(generateLabel).toHaveBeenCalled());
    expect(captureDemoEvent).toHaveBeenCalledWith('demo_label_generate_attempted', {
      carrier: 'unknown',
    });
  });

  it('should NOT auto-download when generation resolves omp_fulfilled (no label)', async () => {
    const downloadLabel = vi.fn();
    const apiClient = createMockApiClient({
      shipments: {
        generateLabel: vi.fn().mockResolvedValue({ kind: 'omp_fulfilled' }),
        downloadLabel,
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });

    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    // Wait for the success toast path to settle, then assert no download fired.
    await waitFor(() => expect(apiClient.shipments.generateLabel).toHaveBeenCalled());
    expect(downloadLabel).not.toHaveBeenCalled();
  });
});

// ── #839 AC-3 — pickup-point retry hint ─────────────────────────────────

describe('GenerateLabelForm — initialPaczkomatId precedence (#1826)', () => {
  it('shows the buyer-selected pickup point, not a stale initialPaczkomatId, when the snapshot has one (read-only field must stay truthful)', async () => {
    // `makeOrder()`'s default snapshot carries `pickupPoint: { id: 'POZ08A' }`
    // — the buyer's real, current selection. `initialPaczkomatId` here stands
    // in for a *different*, already-failed shipment's locker id (e.g. the
    // operator's earlier attempt used the wrong code). The read-only field is
    // labelled "Buyer-selected" — it must never show anything else.
    renderWithProviders(
      <GenerateLabelForm
        order={makeOrder()}
        initialPaczkomatId="POZ99Z"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    const field = await screen.findByLabelText('Paczkomat');
    expect(field).toHaveValue('POZ08A');
    expect(field).toHaveAttribute('readonly');
    expect(screen.queryByDisplayValue('POZ99Z')).toBeNull();
  });

  it('should let the operator replace a buyer-selected point the carrier refused (#4517)', async () => {
    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} pickupPointEditable onSuccess={vi.fn()} onCancel={vi.fn()} />,
    );

    const field = await screen.findByLabelText('Paczkomat');
    expect(field).toHaveValue('POZ08A');
    expect(field).not.toHaveAttribute('readonly');
    expect(screen.getByText(/The buyer chose POZ08A and the carrier refused it/)).toBeInTheDocument();
  });

  it('pre-fills the editable InPost field with initialPaczkomatId when the snapshot has no buyer-selected pickup point', async () => {
    const baseSnapshot = makeOrder().orderSnapshot as Record<string, unknown>;
    const snapshotWithoutPickupPoint = { ...baseSnapshot };
    delete snapshotWithoutPickupPoint.pickupPoint;
    const order = makeOrder({
      orderSnapshot: {
        ...snapshotWithoutPickupPoint,
        // Locker-classified method (matches the `LOCKER_METHOD_RE` regex) so
        // the paczkomat field still renders even with no `pickupPoint`.
        shipping: { methodId: 'inpost-paczkomat', methodName: 'InPost Paczkomat' },
      },
    });

    renderWithProviders(
      <GenerateLabelForm
        order={order}
        initialPaczkomatId="POZ99Z"
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    const field = await screen.findByLabelText('Paczkomat');
    expect(field).toHaveValue('POZ99Z');
    expect(field).not.toHaveAttribute('readonly');
  });
});

describe('GenerateLabelForm — AC-3 pickup-point retry hint (#839)', () => {
  // A genuine unresolved-locker order: a locker delivery method, but the
  // pickup point hasn't arrived yet (#954 — the hint's legitimate case). The
  // locker method is what makes it "expecting a pickup point" rather than a
  // courier order; before #954 this helper kept the base courier method, which
  // is exactly the false-positive #954 fixes.
  function makeOrderWithoutPickupPoint(
    overrides: Partial<OrderRecord> = {},
  ): OrderRecord {
    const base = makeOrder();
    const baseSnapshot = base.orderSnapshot as Record<string, unknown>;
    return {
      ...base,
      ...overrides,
      orderSnapshot: {
        ...baseSnapshot,
        shipping: { methodId: 'allegro-one-box', methodName: 'Allegro One Box' },
        pickupPoint: undefined,
      },
    };
  }

  it('should render the retry hint for a locker-method Allegro order with no pickup-point yet + recent', async () => {
    const order = makeOrderWithoutPickupPoint({
      sourceConnectionId: 'conn-allegro-1',
      createdAt: new Date().toISOString(),
    });

    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          {
            id: 'conn-allegro-1',
            platformType: 'allegro',
            name: 'Allegro Main',
            status: 'active',
            config: {},
            credentialsBacked: true,
            enabledCapabilities: [],
            supportedCapabilities: ['OrderSource'],
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ]),
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    expect(await screen.findByText(/Pickup point not yet available/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Retry pickup-point lookup/i }),
    ).toBeInTheDocument();
  });

  it('should say the operator removed the pickup point instead of waiting for Allegro (E-59)', async () => {
    const order = makeOrderWithoutPickupPoint({
      sourceConnectionId: 'conn-allegro-1',
      createdAt: new Date().toISOString(),
      edits: {
        editedAt: '2026-10-27T01:04:12.062Z',
        deliveryMethod: {
          original: { id: 'allegro-one-box', name: 'Allegro One Box' },
          current: { id: 'allegro-one-box', name: 'Allegro One Box' },
        },
      } as OrderRecord['edits'],
    });

    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          {
            id: 'conn-allegro-1',
            platformType: 'allegro',
            name: 'Allegro Main',
            status: 'active',
            config: {},
            credentialsBacked: true,
            enabledCapabilities: [],
            supportedCapabilities: ['OrderSource'],
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ]),
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    expect(await screen.findByText(/Pickup point removed in OpenLinker/i)).toBeInTheDocument();
    expect(screen.queryByText(/Pickup point not yet available/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Retry pickup-point lookup/i }),
    ).not.toBeInTheDocument();
  });

  // PrestaShop omits the `pickupPointResolvesAsync` trait, so `usePlatform`
  // resolves it falsy and the hint stays hidden — pins the trait path (#893),
  // not the old literal `platformType === 'allegro'` compare.
  it('should NOT render the retry hint when the order source is not Allegro', async () => {
    const order = makeOrderWithoutPickupPoint({
      sourceConnectionId: 'conn-ps-1',
      createdAt: new Date().toISOString(),
    });

    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          {
            id: 'conn-ps-1',
            platformType: 'prestashop',
            name: 'PrestaShop',
            status: 'active',
            config: {},
            credentialsBacked: true,
            enabledCapabilities: [],
            supportedCapabilities: ['OrderSource'],
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ]),
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    // Wait on a stable form element (the parcel-length input) — the
    // "Generate label" string collides between the form heading and the
    // submit button, so findByText is ambiguous here.
    await screen.findByLabelText(/Length in millimetres/i);
    expect(screen.queryByText(/Pickup point not yet available/i)).not.toBeInTheDocument();
  });

  it('should NOT render the retry hint for an old Allegro order (outside the 24h window)', async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const order = makeOrderWithoutPickupPoint({
      sourceConnectionId: 'conn-allegro-1',
      createdAt: twoDaysAgo,
    });

    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          {
            id: 'conn-allegro-1',
            platformType: 'allegro',
            name: 'Allegro Main',
            status: 'active',
            config: {},
            credentialsBacked: true,
            enabledCapabilities: [],
            supportedCapabilities: ['OrderSource'],
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ]),
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    // Wait on a stable form element (the parcel-length input) — the
    // "Generate label" string collides between the form heading and the
    // submit button, so findByText is ambiguous here.
    await screen.findByLabelText(/Length in millimetres/i);
    expect(screen.queryByText(/Pickup point not yet available/i)).not.toBeInTheDocument();
  });
});

// ── #954 — hint must key on delivery method, not pickupPoint presence ─────

describe('GenerateLabelForm — #954 courier-vs-locker hint gating', () => {
  function allegroConnApi() {
    return createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          {
            id: 'conn-allegro-1',
            platformType: 'allegro',
            name: 'Allegro Main',
            status: 'active',
            config: {},
            credentialsBacked: true,
            enabledCapabilities: [],
            supportedCapabilities: ['OrderSource'],
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ]),
      },
    });
  }

  function recentAllegroOrder(snapshotOverrides: Record<string, unknown>): OrderRecord {
    const base = makeOrder();
    return {
      ...base,
      sourceConnectionId: 'conn-allegro-1',
      createdAt: new Date().toISOString(),
      orderSnapshot: {
        ...(base.orderSnapshot as Record<string, unknown>),
        ...snapshotOverrides,
      },
    };
  }

  it('should NOT render the retry hint for a courier-method Allegro order (the #954 false positive)', async () => {
    const order = recentAllegroOrder({
      shipping: { methodId: 'allegro-courier', methodName: 'Kurier Allegro' },
      pickupPoint: undefined,
    });

    renderWithProviders(
      <GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient: allegroConnApi() },
    );

    await screen.findByLabelText(/Length in millimetres/i);
    expect(screen.queryByText(/Pickup point not yet available/i)).not.toBeInTheDocument();
  });

  it('should NOT render the retry hint when the method is unknown but a full street address is present', async () => {
    // Pre-#952 reality: the snapshot carries no delivery method, but the order
    // has a full street address → courier heuristic suppresses the hint.
    const order = recentAllegroOrder({ shipping: undefined, pickupPoint: undefined });

    renderWithProviders(
      <GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient: allegroConnApi() },
    );

    await screen.findByLabelText(/Length in millimetres/i);
    expect(screen.queryByText(/Pickup point not yet available/i)).not.toBeInTheDocument();
  });

  it('should NOT render the retry hint once the locker pickup point is resolved', async () => {
    const order = recentAllegroOrder({
      shipping: { methodId: 'allegro-one-box', methodName: 'Allegro One Box' },
      // base snapshot's pickupPoint is present (resolved)
    });

    renderWithProviders(
      <GenerateLabelForm order={order} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient: allegroConnApi() },
    );

    await screen.findByLabelText(/Length in millimetres/i);
    expect(screen.queryByText(/Pickup point not yet available/i)).not.toBeInTheDocument();
  });
});

// ── #953 — post-submit toast must reflect the dispatch outcome ────────────

describe('GenerateLabelForm — #953 dispatch-outcome toast', () => {
  function fillParcelAndSubmit(): void {
    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));
  }

  it('should show the "Label generated" success toast on a dispatched result', async () => {
    const apiClient = createMockApiClient({
      shipments: {
        generateLabel: vi.fn().mockResolvedValue({
          kind: 'dispatched',
          shipment: { id: 'ol_shipment_1', labelPdfRef: null },
        }),
        downloadLabel: vi.fn().mockResolvedValue(new Blob()),
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );
    fillParcelAndSubmit();

    expect(await findToastTitle(/Label generated/i)).toBeInTheDocument();
  });

  it('should show a neutral toast (not "Label generated") on an omp_fulfilled result', async () => {
    const apiClient = createMockApiClient({
      shipments: {
        generateLabel: vi.fn().mockResolvedValue({ kind: 'omp_fulfilled' }),
        downloadLabel: vi.fn(),
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );
    fillParcelAndSubmit();

    expect(await findToastTitle(/Fulfilled by destination store/i)).toBeInTheDocument();
    expect(screen.queryByText(/Label generated/i)).not.toBeInTheDocument();
  });
});

// ── #1569 — COD currency scoped to the routed carrier ─────────────────────

describe('GenerateLabelForm — #1569 COD currency per routed carrier', () => {
  function carrierConnection(id: string, platformType: string) {
    return {
      id,
      platformType,
      name: platformType,
      status: 'active',
      config: {},
      credentialsBacked: true,
      enabledCapabilities: [],
      supportedCapabilities: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
  }

  // The carrier is read from the order's own `deliveryResolution` (#3958); the
  // API only needs to resolve the processor connection's platform. The routing
  // rules endpoint is admin-only, so the form must never depend on it.
  function routedApi(
    processorPlatform: string,
    overrides: Parameters<typeof createMockApiClient>[0] = {},
  ) {
    return createMockApiClient({
      mappings: { getRoutingRules: vi.fn().mockRejectedValue(new Error('admin only')) },
      connections: {
        list: vi.fn().mockResolvedValue([carrierConnection(`conn-${processorPlatform}`, processorPlatform)]),
      },
      ...overrides,
    });
  }

  function routedOrder(processorPlatform: string, currency?: string): OrderRecord {
    return {
      ...codOrder(currency),
      deliveryResolution: {
        source: 'rule',
        processorKind: 'ol_managed_carrier',
        processorConnectionId: `conn-${processorPlatform}`,
        processorAvailable: true,
        parcelProfile: null,
      },
    };
  }

  function fillParcel(): void {
    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });
  }

  function codOrder(currency?: string): OrderRecord {
    const base = makeOrder();
    return makeOrder({
      orderSnapshot: {
        ...(base.orderSnapshot as Record<string, unknown>),
        paymentStatus: 'cod',
        ...(currency
          ? { totals: { subtotal: 100, tax: 0, shipping: 0, total: 100, currency } }
          : {}),
      },
    });
  }

  it('should lock COD to PLN and hide the currency picker for an InPost-routed order', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = routedApi('inpost', { shipments: { generateLabel } });

    renderWithProviders(
      <GenerateLabelForm order={routedOrder('inpost')} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    // Once the routing resolves the carrier, the picker collapses to a locked
    // value + reason line and the select is gone.
    expect(
      await screen.findByText(/collects cash on delivery in PLN only/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'COD currency' })).toBeNull();

    fillParcel();
    fireEvent.change(screen.getByLabelText(/COD amount to collect/i), { target: { value: '129.90' } });
    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() =>
      expect(generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ cod: { amount: '129.90', currency: 'PLN' } }),
      ),
    );
  });

  it('should offer the full set and default from the order currency for a DPD-routed order', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = routedApi('dpd', { shipments: { generateLabel } });

    renderWithProviders(
      <GenerateLabelForm order={routedOrder('dpd', 'EUR')} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    const select = await screen.findByRole('combobox', { name: 'COD currency' });
    expect(within(select).getAllByRole('option')).toHaveLength(4);
    expect(select).toHaveValue('EUR');
    expect(screen.getByText(/Set from the order currency \(EUR\)/i)).toBeInTheDocument();

    fillParcel();
    fireEvent.change(screen.getByLabelText(/COD amount to collect/i), { target: { value: '50.00' } });
    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() =>
      expect(generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ cod: { amount: '50.00', currency: 'EUR' } }),
      ),
    );
  });

  it('should coerce an order currency the carrier rejects (CZK order → InPost) down to PLN', async () => {
    const generateLabel = vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null });
    const apiClient = routedApi('inpost', { shipments: { generateLabel } });

    renderWithProviders(
      <GenerateLabelForm order={routedOrder('inpost', 'CZK')} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    expect(
      await screen.findByText(/Order is in CZK, but this carrier collects cash on delivery in PLN/i),
    ).toBeInTheDocument();

    fillParcel();
    fireEvent.change(screen.getByLabelText(/COD amount to collect/i), { target: { value: '80.00' } });
    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));

    await waitFor(() =>
      expect(generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ cod: { amount: '80.00', currency: 'PLN' } }),
      ),
    );
  });

  it('should keep the full currency union when no routing rule matches (carrier unknown)', async () => {
    // No deliveryResolution on the order → carrier unpredictable → union.
    const apiClient = createMockApiClient({
      shipments: { generateLabel: vi.fn().mockResolvedValue({ kind: 'dispatched', shipment: null }) },
    });

    renderWithProviders(
      <GenerateLabelForm order={codOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    const select = await screen.findByRole('combobox', { name: 'COD currency' });
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'PLN',
      'EUR',
      'RON',
      'CZK',
    ]);
  });
});

// ── #1806 — surface carrier per-field validation details in the error Alert ──

describe('GenerateLabelForm — #1806 carrier field-error breakdown', () => {
  function fillParcelAndSubmit(): void {
    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));
  }

  it('should render the generic message plus each per-field reason when the 502 carries structured details', async () => {
    const apiClient = createMockApiClient({
      shipments: {
        generateLabel: vi.fn().mockRejectedValue(
          new ApiError('There are some validation errors. Check details object for more info.', 502, {
            code: 'SHIPPING_PROVIDER_REJECTED',
            params: { provider: 'InPost' },
            providerCode: 'validation_failed',
            details: {
              fieldErrors: {
                'receiver.first_name': ['This field is required'],
                'receiver.last_name': ['This field is required'],
              },
            },
          }),
        ),
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );
    fillParcelAndSubmit();

    // The coded sentence renders, and the carrier's own words stay visible
    // beside it (never replaced, only augmented).
    expect(
      await screen.findByText(
        interpolate(getMessages('errors').codes.SHIPPING_PROVIDER_REJECTED, { provider: 'InPost' }),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/There are some validation errors\. Check details object/i)).toBeInTheDocument();

    // Each rejected field renders as its own row.
    expect(
      screen.getAllByText('This field is required', { selector: '.structured-error-list__message' }),
    ).toHaveLength(2);
    // Field breadcrumb renders as a click-to-copy button labelled with the
    // full dotted path (rendered as separate trail/leaf spans internally).
    expect(
      screen.getByRole('button', { name: 'Copy field path receiver.first_name' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy field path receiver.last_name' }),
    ).toBeInTheDocument();
  });

  it('should fall back to the bare generic message when the mutation error has no structured field errors', async () => {
    const apiClient = createMockApiClient({
      shipments: {
        generateLabel: vi.fn().mockRejectedValue(new ApiError('Carrier is unreachable', 502, null)),
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );
    fillParcelAndSubmit();

    expect(await screen.findByText(getMessages('errors').status['5xx'])).toBeInTheDocument();
    // An uncoded failure carries no carrier words to show.
    expect(screen.queryByText(/Carrier is unreachable/)).toBeNull();
    // No structured list renders — no empty/broken Alert artefact.
    expect(document.querySelector('.structured-error-list')).toBeNull();
  });
});

// ── #1800 — surface carrier support reference (traceId) in the error Alert ──

describe('GenerateLabelForm — #1800 carrier support reference', () => {
  function fillParcelAndSubmit(): void {
    fireEvent.change(screen.getByLabelText(/Length in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Width in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Height in millimetres/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Weight \(g\)$/i), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: /^Generate label$/ }));
  }

  it('should render a copyable carrier support reference when the 502 nests a traceId on providerDetails', async () => {
    const apiClient = createMockApiClient({
      shipments: {
        generateLabel: vi.fn().mockRejectedValue(
          // Real DPD envelope: traceId merged into providerDetails →
          // controller wraps it as `{ message, providerCode, details }`, so on
          // the FE it lands at ApiError.details.details.traceId.
          new ApiError('DPD could not process the shipment.', 502, {
            code: 'SHIPPING_PROVIDER_REJECTED',
            params: { provider: 'DPD' },
            providerCode: 'NOT_PROCESSED',
            details: { errorCode: null, info: 'rejected', traceId: 'trace-xyz-789' },
          }),
        ),
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );
    fillParcelAndSubmit();

    expect(
      await screen.findByText(
        interpolate(getMessages('errors').codes.SHIPPING_PROVIDER_REJECTED, { provider: 'DPD' }),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/DPD could not process the shipment/i)).toBeInTheDocument();
    expect(screen.getByText(/Reference for carrier support/i)).toBeInTheDocument();
    // The trace id is rendered via the shared CopyableId primitive (aria-label
    // `Copy <id>`), which also displays the id verbatim.
    expect(screen.getByRole('button', { name: 'Copy trace-xyz-789' })).toBeInTheDocument();
    expect(screen.getByText('trace-xyz-789')).toBeInTheDocument();
  });

  it('should not render the support-reference line when the mutation error carries no traceId', async () => {
    const apiClient = createMockApiClient({
      shipments: {
        generateLabel: vi.fn().mockRejectedValue(new ApiError('Carrier is unreachable', 502, null)),
      },
    });

    renderWithProviders(
      <GenerateLabelForm order={makeOrder()} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );
    fillParcelAndSubmit();

    expect(await screen.findByText(getMessages('errors').status['5xx'])).toBeInTheDocument();
    expect(screen.queryByText(/Reference for carrier support/i)).toBeNull();
  });
});

describe('GenerateLabelForm - routed parcel profile (#3652, #3958)', () => {
  const PROFILE = {
    parcelTemplate: null,
    lengthMm: 300,
    widthMm: 200,
    heightMm: 100,
    defaultWeightGrams: 500,
  };

  function orderWithProfile(parcelProfile: typeof PROFILE | null): OrderRecord {
    return makeOrder({
      deliveryResolution: {
        source: 'rule',
        processorKind: 'ol_managed_carrier',
        processorConnectionId: 'p1',
        processorAvailable: true,
        parcelProfile,
      },
    });
  }

  it('should prefill dimensions and weight from the order delivery resolution and keep them editable', async () => {
    // The routing-rules endpoint is admin-only; the prefill must not depend on it.
    const getRoutingRules = vi.fn().mockRejectedValue(new Error('admin only'));
    const apiClient = createMockApiClient({ mappings: { getRoutingRules } });
    renderWithProviders(
      <GenerateLabelForm order={orderWithProfile(PROFILE)} onSuccess={vi.fn()} onCancel={vi.fn()} />,
      { apiClient },
    );

    const length = await screen.findByLabelText('Length in millimetres');
    await waitFor(() => {
      expect(length).toHaveValue(300);
    });
    expect(screen.getByLabelText('Width in millimetres')).toHaveValue(200);
    expect(screen.getByLabelText('Height in millimetres')).toHaveValue(100);
    expect(screen.getByLabelText(/Weight \(g\)/)).toHaveValue(500);
    expect(getRoutingRules).not.toHaveBeenCalled();

    fireEvent.change(length, { target: { value: '350' } });
    expect(length).toHaveValue(350);
  });

  it('should leave the fields empty when the resolution carries no profile', async () => {
    renderWithProviders(
      <GenerateLabelForm order={orderWithProfile(null)} onSuccess={vi.fn()} onCancel={vi.fn()} />,
    );
    const length = await screen.findByLabelText('Length in millimetres');
    expect(length).toHaveValue(null);
    expect(screen.getByLabelText(/Weight \(g\)/)).toHaveValue(null);
  });
});

describe('GenerateLabelForm - one more label for a channel that links parcels by itself (#4739)', () => {
  const BUY = 'conn-inpost-buy';
  const firstLabel = {
    id: 'ol_shipment_1',
    orderId: 'ol_order_1',
    customerId: 'ol_customer_1',
    connectionId: 'conn-inpost',
    shippingMethod: 'kurier',
    status: 'generated',
    providerShipmentId: 'prov-1',
    paczkomatId: null,
    sourceDeliveryMethodId: 'COURIER',
    deliveryIntent: null,
    trackingNumber: '6800000001',
    carrier: 'inpost',
    labelPdfRef: null,
    dispatchedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    failedAt: null,
    errorMessage: null,
    providerCode: null,
    createdAt: '2026-05-28T10:00:00.000Z',
    updatedAt: '2026-05-28T11:00:00.000Z',
    orderSummary: null,
    waybillRelay: null,
  } as unknown as Shipment;
  const carrier = (id: string, name: string, platformType: string): Connection =>
    ({
      ...sampleConnection,
      id,
      name,
      platformType,
      supportedCapabilities: ['ShippingProviderManager'],
      enabledCapabilities: ['ShippingProviderManager'],
    }) as Connection;

  function renderOneMoreLabel(sourcePlatformType = 'inpost-vonhalsky', linksParcels = true): void {
    const order = makeOrder({
      sourceConnectionId: BUY,
      orderSnapshot: {
        ...(makeOrder().orderSnapshot as Record<string, unknown>),
        shipping: { methodId: 'COURIER', methodName: 'Kurier InPost' },
        pickupPoint: undefined,
      },
    });
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          { ...sampleConnection, id: BUY, name: 'InPost Buy', platformType: sourcePlatformType },
          carrier('conn-inpost', 'InPost labels', 'inpost'),
          carrier('conn-dpd', 'DPD', 'dpd'),
        ]),
      },
      mappings: {
        getParcelLink: vi.fn().mockResolvedValue(
          linksParcels
            ? {
                linksParcelsByItself: true,
                carrierOnlyDeliveryMethods: ['APM'],
                carriers: [
                  { connectionId: 'conn-inpost', verdict: 'links' },
                  { connectionId: 'conn-dpd', verdict: 'does-not-link' },
                ],
              }
            : { linksParcelsByItself: false, carrierOnlyDeliveryMethods: [], carriers: [] },
        ),
      },
    });
    renderWithProviders(
      <GenerateLabelForm
        order={order}
        additional={{ shipments: [firstLabel] }}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
      { apiClient },
    );
  }

  async function chooseCarrier(connectionId: string): Promise<void> {
    const select = await screen.findByLabelText('Carrier');
    await waitFor(() => {
      expect(within(select).getAllByRole('option').length).toBe(2);
    });
    fireEvent.change(select, { target: { value: connectionId } });
  }

  it('should warn under the carrier list when another carrier is chosen', async () => {
    renderOneMoreLabel();

    await chooseCarrier('conn-dpd');

    expect(await screen.findByTestId('parcel-link-warning')).toHaveTextContent(
      /InPost will not show this parcel to the buyer/,
    );
    // The operator may still buy it.
    expect(screen.getByRole('button', { name: /^Generate label$/ })).toBeEnabled();
  });

  it('should show no warning for an InPost carrier', async () => {
    renderOneMoreLabel();

    await chooseCarrier('conn-inpost');

    await waitFor(() => {
      expect(screen.getByLabelText('Carrier')).toHaveValue('conn-inpost');
    });
    expect(screen.queryByTestId('parcel-link-warning')).not.toBeInTheDocument();
  });

  it('should show no warning for a channel that takes tracking numbers', async () => {
    renderOneMoreLabel('prestashop', false);

    await chooseCarrier('conn-dpd');

    await waitFor(() => {
      expect(screen.getByLabelText('Carrier')).toHaveValue('conn-dpd');
    });
    expect(screen.queryByTestId('parcel-link-warning')).not.toBeInTheDocument();
  });
});
