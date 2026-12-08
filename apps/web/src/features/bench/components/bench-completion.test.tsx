import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { BenchParcel } from '../api/bench-parcel.types';
import { BenchCompletionPanel } from './bench-completion-panel';
import { getMessages } from '../../../shared/i18n';

const benchCopy = getMessages('bench');

function parcel(over: Partial<BenchParcel> = {}): BenchParcel {
  return {
    workId: 'w-1',
    version: 4,
    orderReference: 'OL-1',
    buyerName: null,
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
    closedAt: '2026-11-30T10:00:00Z',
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

function documents(slip: 'ready' | 'none', labelState: 'ready' | 'none') {
  return {
    workId: 'w-1',
    invoice: null,
    document: null,
    documentKind: null,
    blockReason: null,
    unresolvedReason: null,
    slip: { state: slip },
    label: {
      state: labelState,
      shipmentId: labelState === 'ready' ? 's1' : null,
      carrier: null,
      trackingNumber: null,
      providerCode: null,
      carrierMessage: null,
      carrierMessageRedacted: false,
      failedAt: null,
    },
  };
}

function mount(
  data: BenchParcel,
  docs: ReturnType<typeof documents>,
  variant?: 'closed',
  onBack?: () => void,
  doneCheck?: string
) {
  const completeParcel = vi.fn().mockResolvedValue({ outcome: 'completed', parcel: parcel({ completedAt: 'x' }) });
  const apiClient = createMockApiClient({
    bench: {
      getDocuments: vi.fn().mockResolvedValue(docs),
      completeParcel,
    },
  });
  renderWithProviders(
    <BenchCompletionPanel
      workId="w-1"
      parcel={data}
      variant={variant}
      onBack={onBack}
      doneCheck={doneCheck}
      trailing={<span data-testid="trailing">reopen</span>}
    />,
    { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() }
  );
  return { completeParcel };
}

describe('BenchCompletionPanel (#4357)', () => {
  it('should complete straight away when there is nothing unprinted to ask about', async () => {
    const { completeParcel } = mount(parcel(), documents('none', 'none'));

    await userEvent.click(await screen.findByTestId('bench-parcel-complete-action'));

    expect(completeParcel).toHaveBeenCalledTimes(1);
  });

  it('should ask first when a gift slip is ready and was never printed', async () => {
    const { completeParcel } = mount(parcel(), documents('ready', 'none'));
    await screen.findByTestId('bench-parcel-complete-action');
    // The documents read must have landed before the press, or the gap is invisible.
    await screen.findByTestId('bench-parcel-complete-action');
    await new Promise((resolve) => setTimeout(resolve, 20));

    await userEvent.click(screen.getByTestId('bench-parcel-complete-action'));

    expect(completeParcel).not.toHaveBeenCalled();
    expect(within(screen.getByRole('alertdialog')).getAllByText(benchCopy.parcel.completion.confirmBodySlip).length).toBeGreaterThan(0);
  });

  it('should still ask in a print dialog when the company switched the print check off', async () => {
    window.localStorage.removeItem('ol.bench.settings.v2');
    const { completeParcel } = mount(parcel(), documents('ready', 'none'), undefined, undefined, 'none');
    await screen.findByTestId('bench-parcel-complete-action');
    await new Promise((resolve) => setTimeout(resolve, 20));

    await userEvent.click(screen.getByTestId('bench-parcel-complete-action'));

    expect(completeParcel).not.toHaveBeenCalled();
    expect(within(screen.getByRole('alertdialog')).getAllByText(benchCopy.parcel.completion.confirmBodySlip).length).toBeGreaterThan(0);
  });

  it('should complete without asking on a kiosk bench when the print check is off', async () => {
    window.localStorage.setItem('ol.bench.settings.v2', JSON.stringify({ printMode: 'kiosk' }));
    const { completeParcel } = mount(parcel(), documents('ready', 'none'), undefined, undefined, 'none');
    await screen.findByTestId('bench-parcel-complete-action');
    await new Promise((resolve) => setTimeout(resolve, 20));

    await userEvent.click(screen.getByTestId('bench-parcel-complete-action'));

    expect(completeParcel).toHaveBeenCalledTimes(1);
    window.localStorage.removeItem('ol.bench.settings.v2');
  });

  it('should put the reopen control and the hint on the same row in the closed variant', async () => {
    mount(parcel(), documents('none', 'none'), 'closed');

    expect(await screen.findByTestId('trailing')).toBeInTheDocument();
    expect(screen.getByText(benchCopy.stage.closed.nextStay)).toBeInTheDocument();
  });

  it('should show the done notice and the undo once the parcel is completed', async () => {
    mount(parcel({ completedAt: '2026-11-30T10:05:00Z' }), documents('none', 'none'));

    expect(await screen.findByTestId('bench-parcel-completed')).toBeInTheDocument();
    expect(screen.getByTestId('bench-parcel-undo-completion-action')).toBeInTheDocument();
  });

  it('should lead with going back to the list once the closed box is done, like the mock', async () => {
    const onBack = vi.fn();
    mount(parcel({ completedAt: '2026-11-30T10:05:00Z' }), documents('none', 'none'), 'closed', onBack);

    await userEvent.click(await screen.findByTestId('bench-parcel-back-action'));

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('bench-parcel-undo-completion-action')).toBeInTheDocument();
    // The "what happens next" hint belongs to the not-yet-done row only.
    expect(screen.queryByText(benchCopy.stage.closed.nextStay)).not.toBeInTheDocument();
  });
});
