import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../../../test/test-utils';
import type { Shipment } from '../api/shipments.types';
import { CourierHandoverPanel } from './courier-handover-panel';

const sound = vi.hoisted(() => vi.fn());
// Sound is only the second signal: every assertion below is on the visible text.
vi.mock('../../bench/lib/bench-scan-sound', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  playScanSound: sound,
}));

afterEach(() => {
  cleanup();
  sound.mockClear();
});

function parcel(id: string, order: string, waybill: string): Shipment {
  return {
    id,
    orderId: `ol_order_${id}`,
    customerId: null,
    connectionId: 'conn-dhl',
    shippingMethod: 'kurier',
    status: 'generated',
    providerShipmentId: `pkg-${id}`,
    paczkomatId: null,
    sourceDeliveryMethodId: null,
    deliveryIntent: null,
    trackingNumber: waybill,
    carrier: 'dhl',
    labelPdfRef: null,
    dispatchedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    failedAt: null,
    errorMessage: null,
    providerCode: null,
    createdAt: '2026-12-07T09:11:00.000Z',
    updatedAt: '2026-12-07T09:12:00.000Z',
    orderSummary: { orderNumber: order } as Shipment['orderSummary'],
    waybillRelay: null,
  };
}

function renderPanel(): void {
  renderWithProviders(
    <CourierHandoverPanel
      open
      onOpenChange={vi.fn()}
      connectionId="conn-dhl"
      kicker="DHL"
      parcels={[parcel('a', '1042', 'WB-1042'), parcel('b', '1043', 'WB-1043')]}
      onResult={vi.fn()}
      foreignCodes={new Map([['dpd-777', 'DPD']])}
    />
  );
}

function scan(code: string): void {
  const field = screen.getByLabelText('Waybill or order number');
  fireEvent.change(field, { target: { value: code } });
  fireEvent.submit(field.closest('form') as HTMLFormElement);
}

describe('CourierHandoverPanel', () => {
  it('should tick the parcel and say which order was added when its waybill is scanned', () => {
    renderPanel();
    expect(screen.getByText('0 / 2')).toBeInTheDocument();

    scan('wb-1042');

    expect(screen.getByTestId('handover-scan-feedback')).toHaveTextContent('Added: order 1042');
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /1042/ })).toBeChecked();
    expect(sound).toHaveBeenCalledWith('ok');
  });

  it('should count a parcel once and say it is already ticked when the same code is scanned twice', () => {
    renderPanel();

    scan('WB-1042');
    scan('WB-1042');

    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(screen.getByTestId('handover-scan-feedback')).toHaveTextContent(
      'This parcel is already ticked'
    );
    expect(sound).toHaveBeenCalledTimes(1);
  });

  it('should tick nothing and name the other carrier when another card parcel is scanned', () => {
    renderPanel();

    scan('DPD-777');

    expect(screen.getByRole('alert')).toHaveTextContent(
      'This is a DPD parcel. Put it aside for the DPD pickup.'
    );
    expect(screen.getByText('0 / 2')).toBeInTheDocument();
    expect(sound).toHaveBeenCalledWith('wrong-item');
  });

  it('should show the scanned code when it is on no pickup list', () => {
    renderPanel();

    scan('XYZ-1');

    expect(screen.getByRole('alert')).toHaveTextContent(
      'This parcel is not on the pickup list: XYZ-1'
    );
    expect(sound).toHaveBeenCalledWith('wrong-item');
  });

  it('should say all parcels are ready when every parcel is ticked', () => {
    renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Tick all (2)' }));

    expect(screen.getByText('All 2 ready')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Untick all' })).toBeInTheDocument();
  });

  it('should explain instead of offering a camera button when the browser cannot read barcodes', () => {
    renderPanel();

    expect(screen.queryByRole('button', { name: 'Scan with camera' })).not.toBeInTheDocument();
    expect(screen.getByTestId('camera-scan-reason')).toHaveTextContent(
      'This browser cannot read a barcode from the camera.'
    );
  });

  it('should offer a full-width camera button when the browser can read barcodes', () => {
    vi.stubGlobal('BarcodeDetector', class {});
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn() },
    });
    try {
      renderPanel();
      expect(screen.getByRole('button', { name: 'Scan with camera' })).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(navigator, 'mediaDevices');
    }
  });

  it('should focus the scan field on open when the device has a fine pointer', () => {
    renderPanel();

    expect(screen.getByLabelText('Waybill or order number')).toHaveFocus();
  });
});
