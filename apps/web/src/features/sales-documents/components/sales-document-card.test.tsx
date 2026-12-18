import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../../../test/test-utils';
import type { SalesDocumentCardInput } from '../lib/sales-document-card-state.types';
import { getMessages } from '../../../shared/i18n';
import { SalesDocumentCard } from './sales-document-card';

const cardCopy = getMessages('sales-documents').documentCard;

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

const bench = (over: Partial<SalesDocumentCardInput>, props = {}): ReturnType<typeof renderWithProviders> =>
  renderWithProviders(<SalesDocumentCard variant="bench" input={input(over)} {...props} />);

const card = (): HTMLElement => screen.getByTestId('sales-document-card-bench');

describe('SalesDocumentCard, bench variant', () => {
  describe('issuing', () => {
    it('should say an invoice is being issued in the provider', () => {
      bench({ status: 'issuing' }, { providerName: 'KSeF' });
      expect(screen.getByText('Invoice being issued in KSeF')).toBeInTheDocument();
    });

    it('should say a receipt is registering', () => {
      bench({ kind: 'fiscal-receipt', status: 'issuing', providerPlatformType: 'eparagony' });
      expect(screen.getByText('Receipt being registered')).toBeInTheDocument();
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
      [{ receiptHandover: 'link', receiptLink: 'loading' }, 'Fetching the link…'],
      [{ receiptHandover: 'link', receiptLink: 'failed' }, 'Could not load the link.'],
      [{ receiptHandover: 'link', receiptLink: 'missing' }, 'There is no link to this receipt.'],
      [{ receiptHandover: null }, 'There is no link to this receipt.'],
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
      expect(within(c).getByText(/Put the document in the box/)).toBeInTheDocument();
      expect(within(c).getByText('Invoice sent straight to KSeF')).toBeInTheDocument();
    });

    it('should show printed with an again control once printed', () => {
      bench({}, { printed: true, onPrint: vi.fn() });
      expect(within(card()).getByText(cardCopy.bench.printed, { exact: false })).toBeInTheDocument();
      expect(within(card()).getByRole('button', { name: cardCopy.bench.printAgain })).toBeInTheDocument();
    });

    it('should not print for a gift, and say it is not in the box', () => {
      bench({ gift: true });
      expect(within(card()).getByText('Do not put it in the box - this is a gift.')).toBeInTheDocument();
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
      expect(within(c).getByText(cardCopy.bench.noneWhy, { exact: false })).toBeInTheDocument();
      expect(within(c).queryByRole('button')).toBeNull();
    });

    it.each([
      ['missing-tax-rate', /no VAT rate/],
      ['trigger-model-batched', /comes with the next batch/],
      ['trigger-model-manual', /Invoice on request only/],
    ])('should explain the %s state', (reason, text) => {
      bench(none(reason));
      expect(within(card()).getByText(text)).toBeInTheDocument();
    });

    it('should render an unknown document neutrally, never as none', () => {
      bench({ kind: 'unknown', status: 'unrecognised' });
      expect(within(card()).getByText('This document cannot be shown here')).toBeInTheDocument();
      expect(within(card()).queryByText(/Keep packing/)).toBeNull();
    });
  });
});

describe('SalesDocumentCard, panel variant', () => {
  const panel = (
    over: Partial<SalesDocumentCardInput>,
    props: Record<string, unknown> = {},
  ): ReturnType<typeof renderWithProviders> =>
    renderWithProviders(
      <SalesDocumentCard
        variant="panel"
        input={input({ surface: 'order', role: 'operator', ...over })}
        issuedAtText="27 Nov 2026, 14:41"
        whyText="rule “Buyer with tax ID → invoice”"
        {...props}
      />,
    );
  const root = (): HTMLElement => screen.getByTestId('sales-document-card-panel');
  const badge = (): string => root().querySelector('.status-card__badge')?.textContent ?? '';

  it('should leave out the why row instead of a dash when no rule is on record for the document', () => {
    panel({}, { whyText: undefined, connection: 'Biuro' });
    expect(within(root()).queryByText(cardCopy.panel.facts.why)).toBeNull();
    expect(within(root()).queryByText('—')).toBeNull();
  });

  it('should name the rule in the why row when one is on record', () => {
    panel({}, { connection: 'Biuro' });
    expect(within(root()).getByText(cardCopy.panel.facts.why)).toBeInTheDocument();
  });

  it.each([
    [{ status: 'issuing' }, 'Issuing'],
    [{ ksefTracked: true, regulatoryStatus: 'submitted', printable: false }, 'Awaiting acceptance'],
    [{ ksefTracked: true, regulatoryStatus: 'accepted' }, 'Accepted in KSeF'],
    [{ ksefTracked: true, regulatoryStatus: 'rejected', printable: false }, 'Rejected by KSeF'],
    [{ status: 'rejected' }, 'Rejected'],
    [{ status: 'in-doubt' }, 'Not confirmed'],
    [{ kind: 'none', status: 'absent', blockReason: 'missing-tax-rate' }, 'On hold'],
    [{ kind: 'none', status: 'absent' }, 'Not issued'],
    [{ kind: 'none', status: 'absent', blockReason: 'trigger-model-batched' }, 'Waiting for the batch'],
    [{ kind: 'none', status: 'absent', blockReason: 'trigger-model-manual' }, 'On request'],
    [{ kind: 'unknown', status: 'unrecognised' }, 'Unknown document'],
    [{ kind: 'fiscal-receipt', providerPlatformType: 'eparagony' }, 'Registered'],
    [{ kind: 'fiscal-receipt', status: 'issuing', providerPlatformType: 'eparagony' }, 'Registering'],
  ] as [Partial<SalesDocumentCardInput>, string][])('should badge %# as %s', (over, text) => {
    panel(over);
    expect(badge()).toBe(text);
  });

  it('should draw the KSeF rail only for a KSeF-tracked invoice, stopping on a rejection', () => {
    const { unmount } = panel({ ksefTracked: true, regulatoryStatus: 'accepted' });
    expect(screen.getByRole('list', { name: 'Stages' })).toBeInTheDocument();
    unmount();
    const rejected = panel({ ksefTracked: true, regulatoryStatus: 'rejected', printable: false });
    expect(within(root()).getByText('Rejected', { selector: 'li' })).toHaveClass('is-stop');
    rejected.unmount();
    panel({ ksefTracked: false });
    expect(screen.queryByRole('list', { name: 'Stages' })).toBeNull();
  });

  it('should show the facts a settled invoice has: number, KSeF number, issued, why', () => {
    panel(
      { ksefTracked: true, regulatoryStatus: 'accepted', ksefNumber: '5252556107-AB' },
      { providerName: 'KSeF' },
    );
    const c = root();
    expect(within(c).getByText('FV/2026/11/0042')).toBeInTheDocument();
    expect(within(c).getByText('5252556107-AB')).toBeInTheDocument();
    expect(within(c).getByText('27 Nov 2026, 14:41')).toBeInTheDocument();
    expect(within(c).getByText(/Buyer with tax ID/)).toBeInTheDocument();
    expect(within(c).getByText('straight to KSeF')).toBeInTheDocument();
  });

  it('should say KSeF will assign the number while waiting, and hold the buyer email', () => {
    panel({ ksefTracked: true, regulatoryStatus: 'submitted', printable: false });
    expect(within(root()).getByText('KSeF assigns it on acceptance')).toBeInTheDocument();
    expect(within(root()).getByText('sent once KSeF accepts it')).toBeInTheDocument();
  });

  it('should say nothing about the buyer email when the send history was not read', () => {
    panel({ mailed: null });
    expect(within(root()).queryByText('To the buyer')).toBeNull();
  });

  it('should explain that a registered receipt is final', () => {
    panel({ kind: 'fiscal-receipt', providerPlatformType: 'eparagony' });
    expect(within(root()).getByText(cardCopy.panel.callout.receiptFinal)).toBeInTheDocument();
  });

  it('should show the provider text to the office and a pointer to a viewer', () => {
    const { unmount } = panel({ status: 'rejected' }, { calloutBody: 'Numbering series FV/eP does not exist' });
    expect(within(root()).getByText('Numbering series FV/eP does not exist')).toBeInTheDocument();
    unmount();
    panel({ status: 'rejected', role: 'viewer' }, { calloutBody: 'Numbering series FV/eP does not exist' });
    expect(within(root()).queryByText('Numbering series FV/eP does not exist')).toBeNull();
    expect(within(root()).getByText('The details are on the order in the OpenLinker app.')).toBeInTheDocument();
  });

  it('should render the host actions and details slots', () => {
    panel({}, { actions: <button type="button">Do it</button>, details: <p>provider facts</p> });
    expect(within(root()).getByRole('button', { name: 'Do it' })).toBeInTheDocument();
    expect(within(root()).getByText('provider facts')).toBeInTheDocument();
  });

  it('should send a viewer to no callout detail and never claim a missing document', () => {
    panel({ kind: 'none', status: 'absent', role: 'viewer' });
    expect(within(root()).getByText('No document will be made for this order')).toBeInTheDocument();
  });
});
