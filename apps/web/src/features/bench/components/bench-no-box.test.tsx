import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { BenchWork } from '../api/bench-work.types';
import { BenchNoBox } from './bench-no-box';

function work(ref: string, id: string): BenchWork {
  return {
    workId: id,
    version: 1,
    orderId: 'o',
    orderReference: ref,
    buyerName: 'Jan',
    dispatchByAt: null,
    parcelIndex: 1,
    parcelTotal: 1,
    lineCount: 1,
    items: [],
    unitsToVerify: 2,
    state: 'packable',
    holdReason: null,
    holdPlacedAt: null,
    expeditedAt: null,
    supportedActions: [],
    assignmentState: 'unassigned',
    claimable: true,
    completedAt: null,
    hasBuyerNote: false,
    buyerNoteAcknowledgedAt: null,
  };
}

function mount(works: BenchWork[], asPacker = false, scanKind: 'waybill' | 'other-sales-space' | 'unknown' = 'unknown') {
  const onOpenParcel = vi.fn();
  const onNarrow = vi.fn();
  const apiClient = createMockApiClient({
    bench: {
      classifyScan: vi.fn().mockResolvedValue({ kind: scanKind, productName: null }),
      listWork: vi.fn().mockResolvedValue({
        works,
        executorName: null,
        routing: { ready: true, reason: null },
        total: works.length,
      }),
    },
  });
  renderWithProviders(<BenchNoBox onOpenParcel={onOpenParcel} onNarrow={onNarrow} />, {
    apiClient,
    sessionAdapter: createAuthenticatedSessionAdapter(
      asPacker
        ? {
            id: 'user_p',
            username: 'packer',
            email: 'packer@example.com',
            role: 'packer',
            permissions: ['bench:read', 'bench:write'],
            analyticsConsent: true,
          }
        : undefined
    ),
  });
  return { onOpenParcel, onNarrow, apiClient };
}

async function typeCode(code: string): Promise<void> {
  const user = userEvent.setup();
  await user.type(screen.getByRole('textbox'), `${code}{Enter}`);
  await act(async () => {
    await Promise.resolve();
  });
}

describe('BenchNoBox (#4350)', () => {
  it('should ask before opening the one parcel a scanned order number names', async () => {
    const { onOpenParcel } = mount([work('123456789', 'w1')]);
    await screen.findByText('You have no open parcel');
    // Let the work list load before the scan is read.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    await typeCode('123456789');

    expect(await screen.findByText('Open parcel 123456789?')).toBeInTheDocument();
    expect(onOpenParcel).not.toHaveBeenCalled();
    // The prompt ignores a press in its first 400 ms, so a scanner's trailing Enter cannot open it.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    await userEvent.click(screen.getByRole('button', { name: /^Open/ }));
    expect(onOpenParcel).toHaveBeenCalledWith('w1');
  });

  it('should cancel the prompt with Esc and send nothing', async () => {
    const { onOpenParcel } = mount([work('123456789', 'w1')]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await typeCode('123456789');
    await screen.findByText('Open parcel 123456789?');

    await userEvent.keyboard('{Escape}');

    expect(screen.queryByText('Open parcel 123456789?')).not.toBeInTheDocument();
    expect(onOpenParcel).not.toHaveBeenCalled();
  });

  it('should narrow the queue when several parcels match', async () => {
    const { onNarrow } = mount([work('123456781', 'a'), work('123456782', 'b')]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    await typeCode('123456');

    expect(await screen.findByText('Several parcels match 123456')).toBeInTheDocument();
    expect(onNarrow).toHaveBeenCalledWith('123456');
  });

  it('should say a code no shipment carries is not recognised', async () => {
    const { onOpenParcel } = mount([work('123456789', 'w1')]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    await typeCode('5901234567890');

    expect(await screen.findByText('Not recognised: 5901234567890')).toBeInTheDocument();
    expect(onOpenParcel).not.toHaveBeenCalled();
  });

  it('should say a tracking number is a tracking number and never open anything', async () => {
    const { onOpenParcel } = mount([work('123456789', 'w1')], false, 'waybill');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    await typeCode('602200000000027');

    expect(await screen.findByText('That is a tracking number')).toBeInTheDocument();
    expect(onOpenParcel).not.toHaveBeenCalled();
  });

  it('should say a parcel of another sales space is one, not an unknown code (#4667)', async () => {
    const { onOpenParcel } = mount([work('123456789', 'w1')], true, 'other-sales-space');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    await typeCode('100200300');

    expect(await screen.findByText('This parcel is from another space')).toBeInTheDocument();
    expect(onOpenParcel).not.toHaveBeenCalled();
  });

  it('should say there is nothing to pack, instead of inviting a scan, when the queue is empty', async () => {
    mount([]);

    expect(await screen.findByTestId('bench-work-empty-idle')).toBeInTheDocument();
    expect(screen.queryByText('You have no open parcel')).not.toBeInTheDocument();
    // Nothing to open, so no field to scan into.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('should say there is nothing to pack when the only rows belong to someone else and no tab shows them', async () => {
    // A packer is sent other people's parcels; none of the three tabs lists them, so a bare
    // length check read "work exists" over a queue that displayed nothing.
    mount(
      [{ ...work('123456789', 'w1'), assignmentState: 'assigned-other', claimable: false }],
      true
    );

    expect(await screen.findByTestId('bench-work-empty-idle')).toBeInTheDocument();
  });
});
