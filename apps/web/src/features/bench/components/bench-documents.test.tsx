/**
 * The paper that travels with the box (#2418, `W3b-5`, stories F1–F4)
 *
 * The load-bearing assertions here are the two absences: a missing invoice must
 * not block anything, and a label this bench cannot do anything about must not
 * offer a control that cannot succeed.
 */
import type { ReactElement } from 'react';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { OpenLinkerPlugin } from '../../../shared/plugins';
import { ApiError } from '../../../shared/api/api-error';
import { parseBenchReceiptLink } from '../api/bench-parcel.schema';
import type {
  BenchDocuments,
  BenchInvoice,
  BenchLabel,
  BenchParcelRoute,
  BenchSalesDocument,
} from '../api/bench-parcel.types';
import { getMessages } from '../../../shared/i18n';
import { BenchOpenBoxProvider, useBenchStageAnswer } from '../hooks/bench-open-box-context';
import { BenchDocumentsPanel } from './bench-documents';

const benchCopy = getMessages('bench');

/** A failed print is said in the stage's answer row; this stands in for the row. */
function StageAnswerProbe(): ReactElement {
  const [answer] = useBenchStageAnswer();
  return (
    <p data-testid="stage-answer">{answer === null ? '' : `${answer.title} ${answer.sub ?? ''}`}</p>
  );
}

const PACKER = {
  id: 'user_packer',
  username: 'Marta Kowalczyk',
  email: null,
  role: 'packer',
  permissions: [],
  analyticsConsent: true,
} as const;

function invoice(over: Partial<BenchInvoice> = {}): BenchInvoice {
  return {
    state: 'ready',
    invoiceId: 'inv-1',
    documentNumber: 'FV/2026/09/0412',
    issuedAt: '2026-09-01T09:14:00Z',
    verificationUrl: null,
    blockReason: null,
    unresolvedReason: null,
    ...over,
  };
}

function label(over: Partial<BenchLabel> = {}): BenchLabel {
  return {
    state: 'ready',
    shipmentId: 'ol_shipment_1',
    carrier: 'InPost',
    trackingNumber: '620012345678',
    providerCode: null,
    carrierMessage: null,
    failedAt: null,
    carrierMessageRedacted: false,
    parcelTemplates: [],
    ...over,
  };
}

interface MountOptions {
  readonly unlabelledTotal?: number;
  readonly packStationLabel?: string | null;
  /** Open is the ordinary state while a packer works a box. */
  readonly closed?: boolean;
  readonly plugins?: readonly OpenLinkerPlugin[];
  readonly getReceiptLink?: (workId: string) => Promise<{ url: string }>;
  /** #3958 - who ships the box. Absent mounts the panel as before. */
  readonly route?: BenchParcelRoute | null;
}

/** F3/F4 is a closed-box state; every unlabelled-block test mounts one. */
const CLOSED: MountOptions = { closed: true };

function mount(
  documents: Partial<BenchDocuments> = {},
  {
    unlabelledTotal = 0,
    packStationLabel = null,
    closed = false,
    plugins,
    getReceiptLink,
    route: parcelRoute,
  }: MountOptions = {}
) {
  const apiClient = createMockApiClient({
    bench: {
      getDocuments: vi.fn().mockResolvedValue({
        workId: 'w-1',
        invoice: invoice(),
        label: label(),
        ...documents,
      }),
      getReceiptLink:
        getReceiptLink ??
        vi.fn().mockResolvedValue({ url: 'https://receipts.example.test/r/16240' }),
      downloadReceipt: vi.fn().mockResolvedValue(new Blob(['%PDF'])),
      listUnlabelledParcels: vi
        .fn()
        .mockResolvedValue({ parcels: [], total: unlabelledTotal, truncated: false }),
      downloadInvoice: vi.fn().mockResolvedValue(new Blob(['%PDF'])),
      // #3340 — the label print goes through the work, not the shipment id.
      downloadLabel: vi.fn().mockResolvedValue(new Blob(['%PDF'])),
    },
  });

  return {
    apiClient,
    ...renderWithProviders(
      <BenchOpenBoxProvider>
        <BenchDocumentsPanel workId="w-1" unitsPacked={6} closed={closed} route={parcelRoute} />
        <StageAnswerProbe />
      </BenchOpenBoxProvider>,
      {
        apiClient,
        ...(plugins === undefined ? {} : { plugins }),
        sessionAdapter: createAuthenticatedSessionAdapter({
          ...PACKER,
          permissions: [],
          packStationLabel,
        }),
      }
    ),
  };
}

/** The invoice's own card: the label card has a Print control of its own. */
const findInvoicePrint = async (): Promise<HTMLElement> =>
  within(await screen.findByTestId('sales-document-card-bench')).findByRole('button', {
    name: 'Print',
  });
const queryInvoicePrint = (): HTMLElement | null =>
  within(screen.getByTestId('sales-document-card-bench')).queryByRole('button', { name: 'Print' });

describe('BenchDocumentsPanel (#2418)', () => {
  // ── F1 ──────────────────────────────────────────────────────────────────
  it('should offer only to print the two papers, and never to make one', async () => {
    mount();

    expect(await findInvoicePrint()).toBeInTheDocument();
    expect(
      within(screen.getByTestId('label-card-bench')).getByRole('button', { name: 'Print' }),
    ).toBeInTheDocument();
    // The bench never issues, so no control here may offer to make one.
    for (const button of screen.getAllByRole('button')) {
      expect(button.textContent ?? '').not.toMatch(/issue|create|generate/i);
    }
  });

  it('should say the invoice goes INSIDE the box and put the label on its own card', async () => {
    mount();
    expect(await screen.findByText(/Put the document in the box/)).toBeInTheDocument();
    expect(screen.getByTestId('label-card-bench')).toBeInTheDocument();
  });

  // ── F2 — named, never silently skipped, and it blocks nothing ────────────
  it('should name a missing document and block nothing', async () => {
    mount(
      withDocument(null, { blockReason: 'missing-tax-rate' })
    );

    const card = await screen.findByTestId('sales-document-card-bench');
    expect(within(card).getByText('Keep packing - one document will not arrive')).toBeInTheDocument();
    expect(within(card).getByText(/no VAT rate/)).toBeInTheDocument();
    // The label still prints — nothing is gated on the missing document.
    expect(
      within(screen.getByTestId('label-card-bench')).getByRole('button', { name: 'Print' }),
    ).toBeInTheDocument();
    // And nothing offers to make the invoice here.
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('should say plainly that no connection issues documents when nothing recorded a reason', async () => {
    mount(withDocument(null));

    const card = await screen.findByTestId('sales-document-card-bench');
    expect(within(card).getByText(/no connection issues receipts or invoices for this channel/i)).toBeInTheDocument();
    expect(within(card).getByText(/will not appear on the list to check/i)).toBeInTheDocument();
  });

  it.each([
    ['trigger-model-manual', /Invoice on request only/i, /only when the buyer asks/i],
    ['trigger-model-batched', /comes with the next batch/i, /in batches/i],
  ])('should say why for the %s block reason', async (blockReason, state, why) => {
    mount(withDocument(null, { blockReason }));

    const card = await screen.findByTestId('sales-document-card-bench');
    expect(within(card).getByText(state)).toBeInTheDocument();
    expect(within(card).getByText(why)).toBeInTheDocument();
  });

  it('should say there is nothing to print when the document is not printable', async () => {
    mount({ invoice: invoice({ state: 'issued-not-printable' }) });

    const card = await screen.findByTestId('sales-document-card-bench');
    expect(within(card).getByText('Issued, not printable')).toBeInTheDocument();
    expect(within(card).getByText('FV/2026/09/0412')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /print/i })).toBeNull();
  });

  // ── a label that failed (the shared label card, #4323) ───────────────────
  const failedLabel = (over: Partial<BenchLabel> = {}): BenchLabel =>
    label({ state: 'unavailable', trackingNumber: null, providerCode: 'LOCKER_FULL', ...over });

  it('should say a closed box is packed without a label, and offer no way to retry it', async () => {
    mount({ label: failedLabel() }, CLOSED);

    const card = await screen.findByTestId('label-card-bench');
    const cardCopy = getMessages('shipments').labelCard.bench;
    expect(within(card).getByText(cardCopy.failedClosed)).toBeInTheDocument();
    expect(within(card).getByText(cardCopy.failedFine)).toBeInTheDocument();
    // NO control on this arm, ever: buying a label needs the address and the
    // measurements, which are not on this screen.
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('should not say "packed" about a box that is still open', async () => {
    mount({ label: failedLabel() });

    const card = await screen.findByTestId('label-card-bench');
    expect(within(card).getByText('The carrier rejected the label')).toBeInTheDocument();
    expect(within(card).queryByText('Packed, but no label')).toBeNull();
  });

  it('should render the carrier code when the carrier prose is withheld from a packer', async () => {
    mount(
      { label: failedLabel({ carrierMessage: null, carrierMessageRedacted: true }) },
      CLOSED
    );

    expect(await screen.findByText(/rejected it with code LOCKER_FULL/i)).toBeInTheDocument();
  });

  it('should say the carrier gave no reason rather than render an empty quotation', async () => {
    mount(
      {
        label: failedLabel({
          providerCode: null,
          carrierMessage: null,
          carrierMessageRedacted: false,
        }),
      },
      CLOSED
    );

    expect(await screen.findByText('The carrier gave no reason.')).toBeInTheDocument();
    expect(screen.queryByText(/What the carrier said/i)).toBeNull();
  });

  it('should not claim the carrier was silent when the reason is merely hidden', async () => {
    mount(
      {
        label: failedLabel({
          providerCode: null,
          carrierMessage: null,
          carrierMessageRedacted: true,
        }),
      },
      CLOSED
    );

    expect(await screen.findByText(/not shown at the bench/i)).toBeInTheDocument();
    expect(screen.queryByText('The carrier gave no reason.')).toBeNull();
  });

  it('should still offer the invoice for inside the box while the label is outstanding', async () => {
    mount({ label: failedLabel() }, CLOSED);

    expect(await findInvoicePrint()).toBeInTheDocument();
  });

  it('should show a label still being bought as pending, never as a refusal', async () => {
    mount({
      label: label({
        state: 'pending',
        phase: 'purchasing',
        shipmentId: null,
        trackingNumber: null,
        carrier: 'inpost',
      }),
    });

    const card = await screen.findByTestId('label-card-bench');
    expect(within(card).getByText(/has not arrived yet/)).toBeInTheDocument();
    expect(within(card).queryByText(/did not issue/)).toBeNull();
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('should offer no print for a voided label (the stage says not to stick it)', async () => {
    mount({
      label: label({ state: 'voided', voidState: 'in-doubt', trackingNumber: '6201' }),
    });

    const card = await screen.findByTestId('label-card-bench');
    expect(within(card).queryByRole('button', { name: 'Print' })).toBeNull();
  });

  // #3420 was reverted: a control that does nothing is not rescued by a
  // disclaimer beside it. This asserts it stays gone — the panel's own rule
  // ("a control wired to nothing is worse than a missing one") has no
  // exception, and the button is the kind of thing a mockup pass re-adds.
  it('renders no camera control at all', async () => {
    mount();

    await findInvoicePrint();
    expect(screen.queryByRole('button', { name: /camera/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/camera/i)).not.toBeInTheDocument();
  });

  // #3404 — the packer/printer binding made visible.
  describe('the printer-binding line', () => {
    it("should render the signed-in packer's own station label", async () => {
      mount({}, { packStationLabel: 'Zebra ZD420 · Bench 3' });

      const line = await screen.findByTestId('bench-documents-printer');
      expect(line).toHaveTextContent('Printing to Zebra ZD420 · Bench 3');
      // And NOT the mockup's trailing "this station's printer, always": the
      // label is stored on the USER, so it follows the packer to whichever
      // bench they sign in at. Asserted rather than merely omitted, because a
      // reassurance that is wrong about where the paper comes out is worse
      // than none, and this clause is exactly what a later parity pass
      // re-adds. See `bench.parcel.documents.printingTo`.
      expect(line).not.toHaveTextContent(/station/i);
      expect(line).not.toHaveTextContent(/always/i);
    });

    it('should render nothing when the packer has no station label set', async () => {
      mount({}, { packStationLabel: null });

      await findInvoicePrint();
      expect(screen.queryByTestId('bench-documents-printer')).not.toBeInTheDocument();
      expect(screen.queryByText(/printing to/i)).not.toBeInTheDocument();
    });
  });
});

// ── #3647: every sales document, in every status ─────────────────────────────
function receiptDoc(over: Partial<BenchSalesDocument> = {}): BenchSalesDocument {
  return {
    kind: 'fiscal-receipt',
    recordId: 'fis-1',
    connectionId: 'conn-ep',
    platformType: 'eparagony',
    status: 'registered',
    failureMode: null,
    documentNumber: '16240',
    completedAt: '2026-09-30T09:00:00Z',
    printable: false,
    verificationUrl: null,
    artefacts: [{ medium: 'link', disposition: 'send', label: 'Receipt', contentType: null }],
    ...over,
  };
}

function invoiceDoc(over: Partial<BenchSalesDocument> = {}): BenchSalesDocument {
  return {
    kind: 'invoice',
    recordId: 'inv-1',
    connectionId: 'conn-ksef',
    platformType: null,
    status: 'issued',
    failureMode: null,
    documentNumber: 'FV/2026/09/0412',
    completedAt: null,
    printable: true,
    verificationUrl: null,
    artefacts: null,
    ...over,
  };
}

/** The shape the API sends since #3646: a `document` slot beside the legacy invoice. */
function withDocument(
  document: BenchSalesDocument | null,
  over: Partial<BenchDocuments> = {},
): Partial<BenchDocuments> {
  return {
    // The legacy slot says "missing" for every non-issued state; the card must
    // ignore it whenever `document` is present.
    invoice: invoice({ state: 'missing', invoiceId: null, blockReason: 'trigger-model-manual' }),
    document,
    documentKind: null,
    blockReason: null,
    unresolvedReason: null,
    ...over,
  };
}

describe('BenchDocumentsPanel - sales documents (#3647)', () => {
  const card = async (): Promise<HTMLElement> => screen.findByTestId('sales-document-card-bench');

  it('should never say no invoice was made for an order with a registered receipt', async () => {
    mount(withDocument(receiptDoc()));

    const c = await card();
    expect(within(c).getByText('Receipt for this order')).toBeInTheDocument();
    expect(within(c).getByText('Receipt issued')).toBeInTheDocument();
    expect(within(c).getByText('16240')).toBeInTheDocument();
    expect(within(c).queryByText(/Keep packing/i)).toBeNull();
  });

  it('should offer a link receipt as a plain new-tab link', async () => {
    mount(withDocument(receiptDoc()));

    const link = await screen.findByRole('link', { name: 'Open the receipt' });
    expect(link).toHaveAttribute('href', 'https://receipts.example.test/r/16240');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('Open it with the link below.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /print the receipt/i })).toBeNull();
  });

  it('should say nothing about paper, the box, or the buyer receiving the receipt', async () => {
    mount(withDocument(receiptDoc()));

    const c = await card();
    expect(c.textContent ?? '').not.toMatch(/paper|inside the box|in the box|sent|delivered|received/i);
  });

  it('should say the link is on its way while it is fetched, never that there is nothing to open', async () => {
    mount(withDocument(receiptDoc()), {
      getReceiptLink: vi
        .fn<(workId: string) => Promise<{ url: string }>>()
        .mockReturnValue(new Promise(() => undefined)),
    });

    expect(await screen.findByText('Fetching the link…')).toBeInTheDocument();
    expect(screen.queryByText('There is no link to this receipt.')).toBeNull();
    expect(screen.queryByText('Could not load the link.')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open the receipt' })).toBeNull();
  });

  it('should show the pending state, not the old failure, while a retry is in flight', async () => {
    const getReceiptLink = vi
      .fn<(workId: string) => Promise<{ url: string }>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockReturnValue(new Promise(() => undefined));
    mount(withDocument(receiptDoc()), { getReceiptLink });

    expect(await screen.findByText('Could not load the link.')).toBeInTheDocument();
    act(() => {
      screen.getByRole('button', { name: 'Try again' }).click();
    });
    expect(await screen.findByText('Fetching the link…')).toBeInTheDocument();
    expect(screen.queryByText('Could not load the link.')).toBeNull();
  });

  it.each(['javascript:alert(document.domain)', 'data:text/html,<script>alert(1)</script>'])(
    'should never render a %s receipt link as an href, and report the link as failed',
    async (url) => {
      mount(withDocument(receiptDoc()), {
        // Through the real boundary parser, which is where a hostile scheme is refused.
        getReceiptLink: () => Promise.resolve().then(() => parseBenchReceiptLink({ url })),
      });

      expect(await screen.findByText('Could not load the link.')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Open the receipt' })).toBeNull();
    }
  );

  it('should offer a retry when the link fails to load', async () => {
    const getReceiptLink = vi
      .fn<(workId: string) => Promise<{ url: string }>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ url: 'https://receipts.example.test/r/16240' });
    mount(withDocument(receiptDoc()), { getReceiptLink });

    expect(await screen.findByText('Could not load the link.')).toBeInTheDocument();
    act(() => {
      screen.getByRole('button', { name: 'Try again' }).click();
    });
    expect(await screen.findByRole('link', { name: 'Open the receipt' })).toBeInTheDocument();
  });

  it('should print a receipt that came as a file', async () => {
    const { apiClient } = mount(
      withDocument(
        receiptDoc({
          artefacts: [
            { medium: 'document', disposition: 'print', label: 'Receipt', contentType: 'application/pdf' },
          ],
        })
      )
    );

    const button = await screen.findByRole('button', { name: 'Print the receipt' });
    act(() => {
      button.click();
    });
    await waitFor(() => {
      expect(apiClient.bench.downloadReceipt).toHaveBeenCalledWith('w-1');
    });
  });

  it('should show a registered receipt with nothing attached as made, with no action', async () => {
    mount(withDocument(receiptDoc({ artefacts: [] })));

    expect(await screen.findByText('There is no link to this receipt.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open the receipt' })).toBeNull();
  });

  it('should show a receipt that is still being registered as on its way', async () => {
    mount(withDocument(receiptDoc({ status: 'registering', artefacts: null, documentNumber: null })));

    expect(await screen.findByText('Receipt being registered')).toBeInTheDocument();
  });

  it('should tell a rejected receipt apart from an unconfirmed one', async () => {
    mount(withDocument(receiptDoc({ status: 'failed', failureMode: 'rejected', artefacts: null })));
    expect(await screen.findByText('The receipt could not be registered')).toBeInTheDocument();
    expect(screen.getByText(/does not stop the parcel/)).toBeInTheDocument();
  });

  it('should not claim an in-doubt receipt did not go through', async () => {
    mount(withDocument(receiptDoc({ status: 'failed', failureMode: 'in-doubt', artefacts: null })));

    expect(await screen.findByText('Receipt not confirmed')).toBeInTheDocument();
    expect(screen.getByText(getMessages('sales-documents').documentCard.bench.doubtReceiptFine)).toBeInTheDocument();
    expect(screen.queryByText(/failed to register/)).toBeNull();
  });

  it.each([
    [{ status: 'issuing' }, /Invoice being issued/],
    [{ status: 'failed', failureMode: 'rejected' }, /The invoice could not be issued/],
    [{ status: 'failed', failureMode: 'in-doubt' }, /Invoice not confirmed/],
  ] as const)('should show an invoice %o as %s, never as missing', async (over, title) => {
    mount(withDocument(invoiceDoc({ ...over, printable: false })));

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByText(/Keep packing/i)).toBeNull();
    expect(queryInvoicePrint()).toBeNull();
  });

  it('should render an issued printable invoice with its number and a Print control', async () => {
    mount(withDocument(invoiceDoc()));

    const c = await card();
    expect(within(c).getByText('FV/2026/09/0412')).toBeInTheDocument();
    expect(within(c).getByText(/Put the document in the box/)).toBeInTheDocument();
    expect(queryInvoicePrint()).toBeInTheDocument();
  });

  it('should show the KSeF number under an issued invoice, and hold printing until KSeF accepts it', async () => {
    const { unmount } = mount(
      withDocument(invoiceDoc({ regulatoryStatus: 'accepted', clearanceReference: '5252556107-20261127-AB' }))
    );
    expect(await screen.findByText('5252556107-20261127-AB')).toBeInTheDocument();
    unmount();

    mount(withDocument(invoiceDoc({ printable: false, regulatoryStatus: 'submitted' })));
    expect(await screen.findByText(/waiting for KSeF/)).toBeInTheDocument();
    expect(queryInvoicePrint()).toBeNull();
  });

  describe('an invoice the authority links to instead of rendering (#3649)', () => {
    const KSEF_URL = 'https://qr.ksef.mf.gov.pl/invoice/1234567890/01-02-2026/abc';
    const linkDoc = (): BenchSalesDocument =>
      invoiceDoc({ printable: false, verificationUrl: KSEF_URL });

    it('should offer the invoice number and an open-online link, and not a print control', async () => {
      mount(withDocument(linkDoc()));

      const link = await screen.findByRole('link', { name: 'Open the invoice online' });
      expect(link).toHaveAttribute('href', KSEF_URL);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      const c = await card();
      expect(within(c).getByText('FV/2026/09/0412')).toBeInTheDocument();
      expect(within(c).queryByRole('button', { name: /print/i })).toBeNull();
    });

    it('should read the link from the legacy invoice slot of an API older than #3646', async () => {
      mount({ invoice: invoice({ state: 'link', verificationUrl: KSEF_URL }), document: undefined });

      expect(await screen.findByRole('link', { name: 'Open the invoice online' })).toHaveAttribute(
        'href',
        KSEF_URL
      );
    });

    it('should keep offering Print for a provider that renders (inFakt, Subiekt)', async () => {
      mount(withDocument(invoiceDoc({ printable: true, verificationUrl: null })));

      expect(await findInvoicePrint()).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Open the invoice online' })).toBeNull();
    });

    it('should say there is no printable version on a 409, not a generic failure', async () => {
      const { apiClient } = mount(withDocument(invoiceDoc()));
      apiClient.bench.downloadInvoice = vi
        .fn()
        .mockRejectedValue(new ApiError('conflict', 409, null));

      const button = await findInvoicePrint();
      act(() => {
        button.click();
      });

      await waitFor(() => {
        expect(screen.getByTestId('stage-answer')).toHaveTextContent(
          benchCopy.parcel.documents.printNotAvailable
        );
      });
      expect(screen.getByTestId('stage-answer')).not.toHaveTextContent(
        benchCopy.stage.answer.printFailedTitle
      );
    });

    it('should still say it did not print for any other failure', async () => {
      const { apiClient } = mount(withDocument(invoiceDoc()));
      apiClient.bench.downloadInvoice = vi.fn().mockRejectedValue(new ApiError('boom', 500, null));

      const button = await findInvoicePrint();
      act(() => {
        button.click();
      });

      await waitFor(() => {
        expect(screen.getByTestId('stage-answer')).toHaveTextContent(
          benchCopy.stage.answer.printFailedTitle
        );
      });
    });
  });

  it('should report the block reason only when there is no document of any kind', async () => {
    mount(withDocument(null, { blockReason: 'trigger-model-manual' }));

    expect(await screen.findByText(/Invoice on request only/i)).toBeInTheDocument();
  });

  it('should render a neutral card for a document kind this build does not know', async () => {
    mount(withDocument(receiptDoc({ kind: 'credit-memo' })));

    expect(await screen.findByText('This document cannot be shown here')).toBeInTheDocument();
    expect(screen.queryByText(/Keep packing/i)).toBeNull();
  });

  describe('the per-integration slot', () => {
    const slotPlugin = (platformType: string): OpenLinkerPlugin => ({
      id: `test-${platformType}`,
      platformType,
      platform: {
        displayName: platformType,
        benchReceiptSection: ({ documentReference, defaultBody }) => (
          <div data-testid="plugin-receipt-body">
            Plugin body for {documentReference}
            {defaultBody}
          </div>
        ),
      },
    });

    it('should let a registered plugin replace the body while the host keeps the frame', async () => {
      mount(withDocument(receiptDoc()), { plugins: [slotPlugin('eparagony')] });

      expect(await screen.findByTestId('plugin-receipt-body')).toHaveTextContent('Plugin body for 16240');
      // The title is the host's, never the plugin's.
      expect(screen.getByText('Receipt for this order')).toBeInTheDocument();
    });

    it('should use the host default when the receipt belongs to a different integration', async () => {
      mount(withDocument(receiptDoc()), { plugins: [slotPlugin('another-provider')] });

      expect(await screen.findByText('Open it with the link below.')).toBeInTheDocument();
      expect(screen.queryByTestId('plugin-receipt-body')).toBeNull();
    });
  });

  describe('refreshing on its own', () => {
    it('should ask again while the receipt is being registered, and stop once it is made', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const getDocuments = vi
          .fn()
          .mockResolvedValueOnce({
            workId: 'w-1',
            label: label(),
            ...withDocument(receiptDoc({ status: 'registering', artefacts: null })),
          })
          .mockResolvedValue({ workId: 'w-1', label: label(), ...withDocument(receiptDoc()) });
        const apiClient = createMockApiClient({
          bench: {
            getDocuments,
            listUnlabelledParcels: vi.fn().mockResolvedValue({ parcels: [], total: 0, truncated: false }),
            getReceiptLink: vi.fn().mockResolvedValue({ url: 'https://receipts.example.test/r/16240' }),
          },
        });
        renderWithProviders(<BenchDocumentsPanel workId="w-1" unitsPacked={1} closed={false} />, {
          apiClient,
          sessionAdapter: createAuthenticatedSessionAdapter({
            ...PACKER,
            permissions: [],
            packStationLabel: null,
          }),
        });

        expect(await screen.findByText('Receipt being registered')).toBeInTheDocument();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(5_000);
        });
        expect(await screen.findByText('Receipt issued')).toBeInTheDocument();

        const callsWhenMade = getDocuments.mock.calls.length;
        await act(async () => {
          await vi.advanceTimersByTimeAsync(60_000);
        });
        expect(getDocuments.mock.calls.length).toBe(callsWhenMade);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});


function route(over: Partial<BenchParcelRoute> = {}): BenchParcelRoute {
  return {
    processorKind: 'ol_managed_carrier',
    processorName: 'InPost',
    fromRule: true,
    processorAvailable: true,
    methodLabel: 'InPost Paczkomat',
    ...over,
  };
}

const NO_LABEL = label({ state: 'none', shipmentId: null, carrier: null, trackingNumber: null });

/** A failed shipment, as a branch-1 row the marketplace reported also looks. */
const FAILED_LABEL = label({
  state: 'unavailable',
  trackingNumber: null,
  providerCode: 'NO_POINT',
  failedAt: '2026-09-01T09:20:00Z',
});

describe('BenchDocumentsPanel - label card by route (#3958)', () => {
  it('should print a ready label for the carrier the route buys', async () => {
    mount({}, { route: route() });

    const card = await screen.findByTestId('label-card-bench');
    expect(within(card).getByText('InPost')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Print' })).toBeInTheDocument();
  });

  it('should say the label comes later when the route buys one and none exists yet', async () => {
    mount({ label: NO_LABEL }, { route: route() });

    const card = await screen.findByTestId('label-card-bench');
    expect(within(card).getByText(/The label will be generated later/)).toBeInTheDocument();
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('should say the shop prepares the label when a rule routes the method to the shop', async () => {
    mount(
      { label: NO_LABEL },
      {
        route: route({
          processorKind: 'omp_fulfilled',
          processorName: 'Kawiarnia Shop',
          methodLabel: 'Courier DPD',
        }),
      }
    );

    const card = await screen.findByTestId('label-card-bench');
    expect(within(card).getByText(/Kawiarnia Shop prepares the label/)).toBeInTheDocument();
    expect(within(card).getByText(/Courier DPD · Kawiarnia Shop ships this method/)).toBeInTheDocument();
  });

  it('should say nobody chose a carrier when no rule exists, and offer packers nothing', async () => {
    mount(
      { label: NO_LABEL },
      {
        route: route({
          processorKind: 'omp_fulfilled',
          processorName: null,
          fromRule: false,
          methodLabel: 'Personal pickup',
        }),
      }
    );

    const card = await screen.findByTestId('label-card-bench');
    expect(within(card).getByText('The label will be generated later.')).toBeInTheDocument();
    expect(within(card).getByText(/No carrier is set for this shipping method yet/)).toBeInTheDocument();
    expect(within(card).getByText('no carrier')).toBeInTheDocument();
    // Packers get no edit action: routing is an admin's.
    expect(within(card).queryByRole('button')).toBeNull();
    expect(within(card).queryByRole('link')).toBeNull();
  });

  it('should never blame the carrier for a failed shipment the shop ships', async () => {
    mount(
      { label: FAILED_LABEL },
      {
        ...CLOSED,
        route: route({ processorKind: 'omp_fulfilled', processorName: 'Kawiarnia Shop' }),
      }
    );

    const card = await screen.findByTestId('label-card-bench');
    expect(within(card).getByText(/Kawiarnia Shop prepares the label/)).toBeInTheDocument();
    expect(within(card).queryByText(/What the carrier said/i)).toBeNull();
    expect(within(card).queryByText(/Packed, but no label/)).toBeNull();
  });

  it('should keep the carrier refusal when the route buys a label and it failed', async () => {
    mount({ label: FAILED_LABEL }, { ...CLOSED, route: route() });

    const card = await screen.findByTestId('label-card-bench');
    expect(within(card).getByText('Packed, but no label')).toBeInTheDocument();
  });

  it('should say the label will not come when the routed carrier is switched off', async () => {
    mount({ label: NO_LABEL }, { route: route({ processorAvailable: false }) });

    const card = await screen.findByTestId('label-card-bench');
    expect(within(card).getByText(/InPost is switched off right now/)).toBeInTheDocument();
  });

  it('should render the shared card even when the route is not known', async () => {
    mount({ label: NO_LABEL }, { route: null });

    expect(await screen.findByTestId('label-card-bench')).toBeInTheDocument();
  });
});
