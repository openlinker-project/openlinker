import { useState, type ReactElement } from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMockApiClient, renderWithProviders, sampleConnection } from '../../../test/test-utils';
import type { Connection } from '../../connections';
import type { CourierHandover } from '../api/shipments.types';
import {
  HandedOverDetail,
  HandedOverList,
  handoverRangeWindow,
  useHandedOver,
  type HandoverDayRange,
} from './courier-handovers-today';

afterEach(cleanup);

const dhl: Connection = { ...sampleConnection, id: 'conn-dhl', name: 'DHL firma', platformType: 'dhl-parcel' };
const inpost: Connection = { ...sampleConnection, id: 'conn-inpost', name: 'InPost paczkomaty', platformType: 'inpost' };

function handover(id: string, connectionId: string, overrides: Partial<CourierHandover> = {}): CourierHandover {
  return {
    id,
    connectionId,
    shipmentIds: [`s-${id}`],
    hasProtocol: true,
    protocolContentType: 'application/pdf',
    protocolIssue: null,
    protocolIssueMessage: null,
    createdAt: new Date().toISOString(),
    parcels: [{ shipmentId: `s-${id}`, trackingNumber: `WB-${id}`, orderId: `ol_order_${id}` }],
    ...overrides,
  };
}

/** The tab as the page wires it: the list in the rail, the picked handover beside it. */
function HandedTab(props: { connections: Connection[] }): ReactElement {
  const [range, setRange] = useState<HandoverDayRange>('today');
  const [dayStart] = useState(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [selected, setSelected] = useState<string | null>(null);
  const data = useHandedOver(props.connections, range, dayStart);
  const entry = data.entries.find((e) => e.id === selected) ?? data.entries[0] ?? null;
  return (
    <>
      <HandedOverList data={data} range={range} onRangeChange={setRange} selectedId={entry?.id ?? null} onSelect={setSelected} />
      {entry ? <HandedOverDetail entry={entry} /> : null}
    </>
  );
}

function render(
  byConnection: Record<string, CourierHandover[]>,
  extra: Record<string, unknown> = {},
  connections = [dhl, inpost]
): ReturnType<typeof vi.fn> {
  const listHandovers = vi.fn((connectionId: string) => Promise.resolve(byConnection[connectionId] ?? []));
  renderWithProviders(<HandedTab connections={connections} />, {
    apiClient: createMockApiClient({ shipments: { listHandovers, ...extra } }),
  });
  return listHandovers;
}

describe('Handed-over tab', () => {
  it('should say nothing was handed over yet when the day is empty', async () => {
    render({});

    expect(await screen.findByText('Nothing handed over yet today.')).toBeInTheDocument();
  });

  it('should list one row per handover with its protocol state, and show the picked one beside it', async () => {
    render({
      'conn-dhl': [handover('a', 'conn-dhl', { shipmentIds: ['s1', 's2'] })],
      'conn-inpost': [handover('c', 'conn-inpost', { hasProtocol: false, protocolContentType: null })],
    });

    const rows = await screen.findAllByRole('button', { name: /DHL firma|InPost paczkomaty/ });
    expect(rows).toHaveLength(2);
    const dhlRow = screen.getByRole('button', { name: /DHL firma/ });
    expect(within(dhlRow).getByText('Protocol ready')).toBeInTheDocument();

    fireEvent.click(dhlRow);
    expect(screen.getByRole('button', { name: 'Download protocol' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /InPost paczkomaty/ }));

    const detail = screen.getByRole('region', { name: 'InPost, InPost paczkomaty' });
    expect(within(detail).getByText('Carrier issues no protocol')).toBeInTheDocument();
    expect(within(detail).queryByRole('button', { name: 'Download protocol' })).toBeNull();
    expect(within(detail).getByText('WB-c')).toBeInTheDocument();
  });

  it('should offer one protocol per label day when the carrier split it', async () => {
    const download = vi.fn().mockResolvedValue(new Blob([new Uint8Array([0x25])]));
    render(
      {
        'conn-dhl': [
          handover('a', 'conn-dhl', {
            protocols: [
              { part: 0, label: '2026-12-08' },
              { part: 1, label: '2026-12-16' },
            ],
          }),
        ],
      },
      { downloadHandoverProtocol: download }
    );

    const buttons = await screen.findAllByRole('button', { name: /^Protocol for/ });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    await waitFor(() => expect(download).toHaveBeenCalledWith('a', 1));
  });

  it('should merge the parcels a carrier reported collected into one row with nothing to fetch', async () => {
    const byCarrier = { source: 'carrier' as const, hasProtocol: false, protocolContentType: null };
    render({
      'conn-inpost': [
        handover('a', 'conn-inpost', byCarrier),
        handover('b', 'conn-inpost', byCarrier),
        handover('c', 'conn-inpost', byCarrier),
      ],
    });

    const row = await screen.findByRole('button', { name: /InPost paczkomaty/ });
    expect(within(row).getByText('3 parcels')).toBeInTheDocument();
    expect(within(row).getByText('Confirmed by the carrier')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download protocol' })).toBeNull();
  });

  it('should show the carrier\'s own words for a refused protocol and ask it again', async () => {
    const retryHandoverProtocol = vi.fn().mockResolvedValue(handover('a', 'conn-dhl'));
    render(
      {
        'conn-dhl': [
          handover('a', 'conn-dhl', {
            hasProtocol: false,
            protocolContentType: null,
            protocolIssue: 'failed',
            protocolIssueMessage: 'These shipments are booked for different days',
          }),
        ],
      },
      { retryHandoverProtocol }
    );

    expect(await screen.findByText('The carrier said: These shipments are booked for different days')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(retryHandoverProtocol).toHaveBeenCalledWith('a'));
  });

  it('should ask for yesterday with an exclusive upper bound when the day picker changes', async () => {
    const listHandovers = render({});
    await screen.findByText('Nothing handed over yet today.');

    fireEvent.click(screen.getByRole('radio', { name: 'Yesterday' }));

    expect(await screen.findByText('Nothing was handed over that day.')).toBeInTheDocument();
    const last = listHandovers.mock.calls.at(-1) as unknown as [string, string, string];
    expect(new Date(last[2]).getTime() - new Date(last[1]).getTime()).toBeGreaterThan(0);
  });
});

describe('handoverRangeWindow', () => {
  const midnight = new Date(2026, 11, 15);

  it('should keep today open-ended and close yesterday at midnight', () => {
    expect(handoverRangeWindow('today', midnight)).toEqual({ since: midnight.toISOString() });
    expect(handoverRangeWindow('yesterday', midnight)).toEqual({
      since: new Date(2026, 11, 14).toISOString(),
      until: midnight.toISOString(),
    });
    expect(handoverRangeWindow('week', midnight)).toEqual({ since: new Date(2026, 11, 9).toISOString() });
  });
});
