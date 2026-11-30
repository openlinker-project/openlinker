import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SalesDocumentCardInput } from '../lib/sales-document-card-state.types';
import { SalesDocumentCard } from './sales-document-card';

afterEach(cleanup);

function input(over: Partial<SalesDocumentCardInput> = {}): SalesDocumentCardInput {
  return {
    surface: 'bench',
    kind: 'invoice',
    status: 'issued',
    documentNumber: 'FV/2026/11/0042',
    ksefNumber: null,
    regulatoryStatus: null,
    ksefTracked: false,
    printable: true,
    verificationUrl: null,
    receiptHandover: null,
    receiptLink: 'idle',
    blockReason: null,
    unresolvedReason: null,
    providerPlatformType: 'ksef',
    mailed: null,
    warehouseRelease: null,
    gift: false,
    role: 'packer',
    ...over,
  };
}

const bench = (over: Partial<SalesDocumentCardInput>, props = {}): ReturnType<typeof render> =>
  render(<SalesDocumentCard variant="bench" input={input(over)} {...props} />);

const card = (): HTMLElement => screen.getByTestId('sales-document-card-bench');

describe('SalesDocumentCard, bench variant', () => {
  describe('issuing', () => {
    it('should say an invoice is being issued in the provider', () => {
      bench({ status: 'issuing' }, { providerName: 'KSeF' });
      expect(screen.getByText('Invoice on its way · being issued in KSeF')).toBeInTheDocument();
    });

    it('should say a receipt is registering', () => {
      bench({ kind: 'fiscal-receipt', status: 'issuing', providerPlatformType: 'eparagony' });
      expect(screen.getByText('Receipt on its way · registering')).toBeInTheDocument();
    });
  });

  describe('a registered receipt', () => {
    const receipt = (over: Partial<SalesDocumentCardInput>): Partial<SalesDocumentCardInput> => ({
      kind: 'fiscal-receipt',
      providerPlatformType: 'eparagony',
      documentNumber: 'PAR/16243',
      ...over,
    });

    it('should print a receipt that came as a file', async () => {
      const onPrint = vi.fn();
      bench(receipt({ receiptHandover: 'document' }), { onPrint });
      await userEvent.click(screen.getByRole('button', { name: 'Print the receipt' }));
      expect(onPrint).toHaveBeenCalledTimes(1);
    });

    it.each([
      [{ receiptHandover: 'link', receiptLink: 'ready' }, 'Open it with the link below.'],
      [{ receiptHandover: 'link', receiptLink: 'loading' }, 'Fetching the link. One moment.'],
      [{ receiptHandover: 'link', receiptLink: 'failed' }, 'Could not load the link.'],
      [{ receiptHandover: 'link', receiptLink: 'missing' }, 'The system has no link to this receipt.'],
      [{ receiptHandover: null }, 'The system has no link to this receipt.'],
    ] as [Partial<SalesDocumentCardInput>, string][])('should show %# as "%s"', (over, text) => {
      bench(receipt(over), { receiptUrl: 'https://r.example/1' });
      expect(within(card()).getByText(text)).toBeInTheDocument();
    });

    it('should say nothing about paper, the box or the buyer receiving it', () => {
      bench(receipt({ receiptHandover: 'document' }));
      expect(card().textContent ?? '').not.toMatch(/paper|inside the box|sent|delivered|received/i);
    });

    it('should give a registered receipt to a plugin body', () => {
      bench(receipt({ receiptHandover: 'document' }), {
        receiptSection: (defaultBody: unknown) => (
          <div data-testid="plugin">
            {defaultBody as never}
            plugin
          </div>
        ),
      });
      expect(screen.getByTestId('plugin')).toBeInTheDocument();
    });
  });

  describe('an issued invoice', () => {
    it('should show the number, the KSeF number and a Print control, with the inside-the-box line', () => {
      bench(
        { regulatoryStatus: 'accepted', ksefTracked: true, ksefNumber: '5252556107-20261127-AB' },
        { onPrint: vi.fn() },
      );
      const c = card();
      expect(within(c).getByText('FV/2026/11/0042')).toBeInTheDocument();
      expect(within(c).getByText('5252556107-20261127-AB')).toBeInTheDocument();
      expect(within(c).getByRole('button', { name: 'Print' })).toBeInTheDocument();
      expect(within(c).getByText(/Goes INSIDE the box/)).toBeInTheDocument();
      expect(within(c).getByText('Invoice sent straight to KSeF')).toBeInTheDocument();
    });

    it('should show printed with an again control once printed', () => {
      bench({}, { printed: true, onPrint: vi.fn() });
      expect(within(card()).getByText('printed', { exact: false })).toBeInTheDocument();
      expect(within(card()).getByRole('button', { name: 'again' })).toBeInTheDocument();
    });

    it('should not print for a gift, and say it is not in the box', () => {
      bench({ gift: true });
      expect(within(card()).getByText('Not in the box: a gift.')).toBeInTheDocument();
      expect(within(card()).getByText('not printed')).toBeInTheDocument();
      expect(within(card()).queryByRole('button')).toBeNull();
    });

    it('should hold printing while KSeF has not accepted it', () => {
      bench({ ksefTracked: true, regulatoryStatus: 'submitted', printable: false });
      expect(within(card()).getByText(/waiting for KSeF/)).toBeInTheDocument();
      expect(within(card()).queryByRole('button')).toBeNull();
    });

    it('should say KSeF rejected it, without blocking the parcel', () => {
      bench({ ksefTracked: true, regulatoryStatus: 'rejected', printable: false });
      expect(within(card()).getByText('KSeF rejected the invoice')).toBeInTheDocument();
      expect(within(card()).getByText(/does not stop the parcel/)).toBeInTheDocument();
    });
  });

  it('should open a link-only invoice online', () => {
    bench({ printable: false, verificationUrl: 'https://qr.example/1' });
    const link = within(card()).getByRole('link', { name: 'Open the invoice online' });
    expect(link).toHaveAttribute('href', 'https://qr.example/1');
    expect(within(card()).getByText('Print from the online page')).toBeInTheDocument();
  });

  it('should say an invoice with no printable version cannot be printed', () => {
    bench({ printable: false });
    expect(within(card()).getByText('Issued, not printable')).toBeInTheDocument();
    expect(within(card()).queryByRole('button')).toBeNull();
  });

  describe('failure', () => {
    it('should add the retry hint for staff only', () => {
      const { unmount } = bench({ status: 'rejected' });
      expect(within(card()).queryByText(/retried from the order detail/)).toBeNull();
      unmount();
      bench({ status: 'rejected', role: 'operator' });
      expect(within(card()).getByText(/retried from the order detail/)).toBeInTheDocument();
    });

    it('should say not confirmed, for an invoice and a receipt', () => {
      const { unmount } = bench({ status: 'in-doubt' });
      expect(within(card()).getByText('Invoice not confirmed')).toBeInTheDocument();
      unmount();
      bench({ kind: 'fiscal-receipt', status: 'in-doubt', providerPlatformType: 'eparagony' });
      expect(within(card()).getByText('Receipt not confirmed')).toBeInTheDocument();
    });
  });

  describe('no document', () => {
    const none = (blockReason: string | null): Partial<SalesDocumentCardInput> => ({
      kind: 'none',
      status: 'absent',
      blockReason,
      providerPlatformType: null,
      documentNumber: null,
    });

    it('should keep the packer packing and name who is not told', () => {
      bench(none(null));
      const c = card();
      expect(within(c).getByText('Keep packing - one document will not arrive')).toBeInTheDocument();
      expect(within(c).getByText('no connection')).toBeInTheDocument();
      expect(within(c).queryByRole('button')).toBeNull();
    });

    it.each([
      ['missing-tax-rate', /No VAT rate/],
      ['trigger-model-batched', /comes with the next batch/],
      ['trigger-model-manual', /Nobody is told automatically/],
    ])('should explain the %s state', (reason, text) => {
      bench(none(reason));
      expect(within(card()).getByText(text)).toBeInTheDocument();
    });

    it('should render an unknown document neutrally, never as none', () => {
      bench({ kind: 'unknown', status: 'unrecognised' });
      expect(within(card()).getByText('This screen cannot show this document')).toBeInTheDocument();
      expect(within(card()).queryByText(/Keep packing/)).toBeNull();
    });
  });
});
