import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { BenchDocuments, BenchParcel } from '../api/bench-parcel.types';
import { getMessages } from '../../../shared/i18n';
import { BenchClosed } from './bench-closed';

const closedCopy = getMessages('bench').stage.closed;

function parcel(over: Partial<BenchParcel> = {}): BenchParcel {
  return {
    workId: 'w-1',
    version: 4,
    orderReference: 'OL-1',
    buyerName: 'Jan',
    totalAmount: null,
    currency: null,
    carrierName: null,
    route: null,
    dispatchByAt: null,
    parcelIndex: 1,
    parcelTotal: 1,
    refusal: null,
    holdReason: null,
    sourceChange: null,
    closedAt: '2026-11-30T14:32:00Z',
    packedByUserId: null,
    assignedToUserId: null,
    invoicePrintedAt: null,
    labelPrintedAt: null,
    completedAt: null,
    lines: [],
    packerNotes: [],
    buyerNote: null,
    buyerNoteAcknowledgedAt: null,
    buyerNoteAcknowledgedByUserId: null,
    hasBuyerNote: false,
    otherParcelBuyerNoteAcknowledgements: [],
    packingPolicy: { doneCheck: 'printed', afterDone: 'stay', shelf: 'hold', labelAtAcceptance: false },
    ...over,
  };
}

function documents(over: Partial<BenchDocuments> = {}): BenchDocuments {
  return {
    workId: 'w-1',
    invoice: null,
    document: {
      kind: 'fiscal-receipt',
      recordId: 'r1',
      connectionId: 'c1',
      platformType: 'eparagony',
      status: 'registered',
      failureMode: null,
      documentNumber: 'PAR/16243',
      completedAt: null,
      printable: false,
      verificationUrl: null,
      artefacts: [{ medium: 'link', disposition: 'display', label: null, contentType: null }],
    },
    documentKind: 'fiscal-receipt',
    blockReason: null,
    unresolvedReason: null,
    slip: { state: 'none' },
    label: {
      state: 'ready',
      shipmentId: 's1',
      carrier: 'InPost ShipX',
      trackingNumber: '602222096600153029618129',
      providerCode: null,
      carrierMessage: null,
      carrierMessageRedacted: false,
      failedAt: null,
      parcelTemplates: ['A', 'B'],
    },
    ...over,
  };
}

function mount(data: BenchParcel, docs: BenchDocuments, role?: string) {
  const downloadLabel = vi.fn().mockResolvedValue(new Blob(['x'], { type: 'application/pdf' }));
  const apiClient = createMockApiClient({
    bench: { getDocuments: vi.fn().mockResolvedValue(docs), downloadLabel },
  });
  renderWithProviders(
    <BenchClosed
      parcel={data}
      workId="w-1"
      canWrite
      units={6}
      onReopen={vi.fn()}
      reopening={false}
      reopenNotice={null}
    />,
    {
      apiClient,
      sessionAdapter: role === undefined ? createAuthenticatedSessionAdapter() : createAuthenticatedSessionAdapter({ id: 'user_2', username: role, email: null, role, permissions: [] }),
    }
  );
  return { downloadLabel };
}

describe('BenchClosed task rows (#4357)', () => {
  it('should name the carrier for a packer in words, with no connection chip', async () => {
    mount(parcel(), documents(), 'packer');
    expect(await screen.findByText('InPost ShipX')).toBeInTheDocument();
    expect(document.querySelector('.connection-chip, .platform-chip')).toBeNull();
  });

  it('should list the label with its carrier chip and a print action', async () => {
    mount(parcel(), documents());

    expect(await screen.findByText('InPost ShipX')).toBeInTheDocument();
    // Twice: the label slip itself and the label's task row.
    expect(screen.getAllByRole('button', { name: closedCopy.printAction })).toHaveLength(2);
  });

  it('should leave Change size to the label card, not the task list', async () => {
    mount(parcel(), documents());

    expect(await screen.findByText('InPost ShipX')).toBeInTheDocument();
    expect(screen.queryByText(/Change size/i)).not.toBeInTheDocument();
  });

  it('should name the label chip after the routed connection, not the carrier code', async () => {
    mount(
      parcel({
        route: {
          processorKind: 'ol_managed_carrier',
          processorName: 'InPost (sandbox)',
          fromRule: true,
          processorAvailable: true,
          methodLabel: null,
        },
      }),
      documents({ label: { ...documents().label, carrier: 'inpost' } })
    );

    expect(await screen.findByText('InPost (sandbox)')).toBeInTheDocument();
    expect(screen.queryByText('inpost')).not.toBeInTheDocument();
  });

  it('should say a link receipt needs nothing in the box, with its number', async () => {
    mount(parcel(), documents());

    expect(await screen.findByText('PAR/16243')).toBeInTheDocument();
    expect(screen.getByText(/nothing goes in the box/i)).toBeInTheDocument();
  });

  it('should show the printed state and a reprint once the label was printed', async () => {
    mount(parcel({ labelPrintedAt: '2026-11-30T14:35:00Z' }), documents());

    // The slip and the task row both say it went to print; the row offers the reprint.
    expect((await screen.findAllByText(new RegExp(closedCopy.sentToPrint, 'i'))).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: closedCopy.printAgain })).toBeInTheDocument();
  });

  it('should replace the document row with the priceless slip row for a gift order', async () => {
    mount(parcel({ isGiftOrder: true }), documents({ slip: { state: 'ready' } }));

    // The slip is named by the title and by its own task row.
    expect(await screen.findByText(closedCopy.slipRow)).toBeInTheDocument();
    expect(screen.getByText(closedCopy.giftNoDoc)).toBeInTheDocument();
    expect(screen.queryByText('PAR/16243')).toBeNull();
  });

  it('should list every connection answer open beside the tasks for staff', async () => {
    mount(
      parcel({
        channels: [
          { connectionId: 'c1', role: 'source', state: 'ok', at: '2026-11-30T14:40:00Z' },
          { connectionId: 'c2', role: 'mirror', state: 'rejected', at: '2026-11-30T14:40:00Z' },
        ],
      }),
      documents()
    );

    // The session resolves after the first render, and a packer gets the folded summary until then.
    await waitFor(() => {
      expect(screen.getByTestId('bench-shipping-notice').tagName).toBe('DIV');
    });
    expect(await screen.findByText(/accepted ✓/i)).toBeInTheDocument();
  });

  it.each(['packer', 'viewer'])('should hide the shipping notice from a %s', async (role) => {
    mount(
      parcel({
        channels: [{ connectionId: 'c2', role: 'mirror', state: 'rejected', at: '2026-11-30T14:40:00Z' }],
      }),
      documents(),
      role
    );

    expect(await screen.findByTestId('bench-parcel-closed')).toBeInTheDocument();
    expect(screen.queryByTestId('bench-shipping-notice')).toBeNull();
  });

  it('should name who packed the box in the sub line (#4372)', async () => {
    mount(parcel({ packedByName: 'Tomasz N.' }), documents());

    expect(await screen.findByText(/packed by Tomasz N\./i)).toBeInTheDocument();
  });

  it('should print the label through the work-scoped route', async () => {
    const { downloadLabel } = mount(parcel(), documents());

    await userEvent.click(await screen.findByTestId('bench-label-slip'));

    expect(downloadLabel).toHaveBeenCalledWith('w-1');
  });
});

describe('BenchClosed carton (#4340)', () => {
  it('should ask to close the box and stick the label on when the label is ready', async () => {
    mount(parcel(), documents());

    expect(
      await screen.findByRole('heading', { name: 'Seal the box and stick the label on' })
    ).toBeInTheDocument();
  });

  it('should replay the closing from the start when the carton is clicked', async () => {
    mount(parcel(), documents());
    const before = document.querySelector('.bench-carton');
    expect(before).not.toBeNull();

    await userEvent.click(before as Element);

    const after = document.querySelector('.bench-carton');
    expect(after).not.toBe(before);
  });
});
