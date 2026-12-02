/**
 * SalesDocumentPanel — component tests (#2160, ADR-041 §3a/3b)
 *
 * Covers the four states the issue's acceptance criteria name: filled,
 * empty + gate-block reason, and the two cross-kind write-path-refusal
 * states (register-receipt blocked by an existing invoice, and the mirror
 * image). Also pins the capability gate and that the page never renders two
 * independent panels — there is exactly one `.sales-document-panel`.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  renderWithProviders,
  createMockApiClient,
  sampleConnection,
  createAuthenticatedSessionAdapter,
  findToastTitle,
  findToastDescription,
} from '../../../test/test-utils';
import { ApiError } from '../../../shared/api/api-error';
import { formatAmount } from '../../../shared/format/format-amount';
import { PermissionValues } from '../../../shared/auth/session.types';
import type { Connection } from '../../connections';
import type { OrderRecord } from '../api/orders.types';
import type { InvoiceRecord } from '../../invoicing';
import type {
  FiscalRegistrationRecord,
  ReconcileFiscalRegistrationResult,
} from '../../fiscalization';
import { SalesDocumentPanel } from './sales-document-panel';

const technicalHosts: HTMLElement[] = [];

afterEach(() => {
  cleanup();
  technicalHosts.splice(0).forEach((host) => host.remove());
});

const ORDER_ID = 'ord_1';
const INVOICE_CONN_ID = 'conn_inv';
const FISCAL_CONN_ID = 'conn_fiscal';

const adminSession = { sessionAdapter: createAuthenticatedSessionAdapter() };

const order: OrderRecord = {
  internalOrderId: ORDER_ID,
  customerId: null,
  sourceConnectionId: 'conn_src',
  sourceEventId: null,
  orderSnapshot: {},
  syncStatus: [],
  syncAttempts: [],
  recordStatus: 'ready',
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
};

const invoicingConnection: Connection = {
  ...sampleConnection,
  id: INVOICE_CONN_ID,
  name: 'Subiekt GT',
  status: 'active',
  enabledCapabilities: ['Invoicing'],
  supportedCapabilities: ['Invoicing'],
};

const fiscalConnection: Connection = {
  ...sampleConnection,
  id: FISCAL_CONN_ID,
  name: 'eparagony.pl',
  status: 'active',
  enabledCapabilities: ['Fiscalization'],
  supportedCapabilities: ['Fiscalization'],
};

function makeInvoice(over: Partial<InvoiceRecord> = {}): InvoiceRecord {
  return {
    id: 'inv_1',
    connectionId: INVOICE_CONN_ID,
    orderId: ORDER_ID,
    providerType: 'subiekt-gt',
    documentType: 'invoice',
    status: 'issued',
    providerInvoiceId: 'pi_1',
    providerInvoiceNumber: 'FV/2026/06/001',
    regulatoryStatus: 'not-applicable',
    clearanceReference: null,
    pdfUrl: 'https://subiekt.example/inv/1.pdf',
    failureMode: null,
    failureCode: null,
    failureReason: null,
    issuedAt: '2026-06-02T00:00:00.000Z',
    createdAt: '2026-06-02T00:00:00.000Z',
    updatedAt: '2026-06-02T00:00:00.000Z',
    orderSummary: null,
    ...over,
  };
}

function makeFiscalRecord(over: Partial<FiscalRegistrationRecord> = {}): FiscalRegistrationRecord {
  return {
    id: 'fr_1',
    connectionId: FISCAL_CONN_ID,
    orderId: ORDER_ID,
    providerType: 'eparagony',
    idempotencyKey: `fiscal:${FISCAL_CONN_ID}:${ORDER_ID}`,
    attempt: 0,
    previousAttemptId: null,
    status: 'registered',
    providerReference: 'ep_1',
    documentReference: '1/2026/08/14',
    signingIdentity: 'ABC 1234567890',
    registeredAt: '2026-08-14T09:44:00.000Z',
    regimeExtras: null,
    artefacts: [],
    failureMode: null,
    failureReason: null,
    providerFailureDetails: null,
    createdAt: '2026-08-14T09:43:00.000Z',
    updatedAt: '2026-08-14T09:44:00.000Z',
    ...over,
  };
}

const notFound = (): ApiError =>
  new ApiError('No invoice for order', 404, { message: 'No invoice for order' });

/** The panel's own live region - the one every wait/outcome is announced in. */
function liveAnnouncement(): string {
  return (document.querySelector('p.sr-only[role="status"]')?.textContent ?? '').replace(/\u200B$/, '');
}

/** How many times a sentence appears anywhere in the rendered page. */
function occurrences(sentence: string): number {
  return (document.body.textContent ?? '').split(sentence).length - 1;
}

describe('SalesDocumentPanel — capability gate', () => {
  it('renders nothing when no connection declares Invoicing or Fiscalization', async () => {
    const { container } = renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({ connections: { list: vi.fn().mockResolvedValue([sampleConnection]) } }),
    });
    await waitFor(() => expect(container.querySelector('.sales-document-panel--loading')).toBeNull());
    expect(container.querySelector('.sales-document-panel')).toBeNull();
  });

  it('renders exactly one panel, never two independent ones', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection, fiscalConnection]) },
        invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([]) },
      }),
      ...adminSession,
    });
    // The panel carries no title of its own: the column heading above it names it (#4380).
    await waitFor(() => expect(document.querySelectorAll('.sales-document-panel')).toHaveLength(1));
    expect(document.querySelectorAll('.sales-document-panel')).toHaveLength(1);
  });
});

describe('SalesDocumentPanel — state 1: filled (invoice)', () => {
  it('renders the issued invoice inside a filled doc-slot', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder: vi.fn().mockResolvedValue(makeInvoice()) },
      }),
      ...adminSession,
    });
    expect(await screen.findByText('FV/2026/06/001')).toBeInTheDocument();
    expect(document.querySelector('.doc-slot--filled')).not.toBeNull();
    expect(document.querySelector('.document-headline')).toBeNull();
  });
});

describe('SalesDocumentPanel — state 1: filled (fiscal receipt)', () => {
  it('renders the registered receipt inside a filled doc-slot when no invoice exists', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={addTechnicalHost()} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([makeFiscalRecord()]) },
      }),
      ...adminSession,
    });
    expect(await screen.findByText('1/2026/08/14')).toBeInTheDocument();
    expect(screen.getByText('ABC 1234567890')).toBeInTheDocument();
    expect(document.querySelector('.doc-slot--filled')).not.toBeNull();
  });
});

describe('SalesDocumentPanel - technical details disclosure (#4065)', () => {
  it('should render the technical list into the element the page passes, and nowhere while it has none', async () => {
    const host = addTechnicalHost();
    const props = {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder: vi.fn().mockResolvedValue(makeInvoice()) },
      }),
      ...adminSession,
    };
    const { rerender } = renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, props);

    await screen.findByText('FV/2026/06/001');
    expect(screen.queryByTestId('sales-document-technical-details')).toBeNull();

    rerender(<SalesDocumentPanel technicalSlot={host} order={order} />);
    expect(host.contains(screen.getByTestId('sales-document-technical-details'))).toBe(true);
  });

  it('should keep the receipt number and date visible and hide the rest in a closed disclosure when a receipt is registered', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={addTechnicalHost()} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: {
          listForOrder: vi.fn().mockResolvedValue([
            makeFiscalRecord({
              regimeExtras: { processingMode: 'ONLINE', POSID: 'pos-7' },
            }),
          ]),
        },
      }),
      ...adminSession,
    });

    const receiptNumber = await screen.findByText('1/2026/08/14');
    expect(receiptNumber.closest('details')).toBeNull();

    const disclosure = screen.getByTestId('sales-document-technical-details');
    expect(disclosure.tagName).toBe('DETAILS');
    expect(disclosure).not.toHaveAttribute('open');
    expect(screen.getByText('Technical details (3)')).toBeInTheDocument();

    expect(screen.getByText('ABC 1234567890').closest('details')).toBe(disclosure);
    expect(screen.getByText('Processing mode').closest('details')).toBe(disclosure);
    expect(screen.getByText('POSID').closest('details')).toBe(disclosure);
    const extraValue = screen.getByText('ONLINE');
    expect(extraValue.closest('details')).toBe(disclosure);
    expect(extraValue.closest('.key-value-list__value--mono')).not.toBeNull();
  });

  it('should keep the invoice number visible and hide the document type when an invoice is issued', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={addTechnicalHost()} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder: vi.fn().mockResolvedValue(makeInvoice()) },
      }),
      ...adminSession,
    });

    const invoiceNumber = await screen.findByText('FV/2026/06/001');
    expect(invoiceNumber.closest('details')).toBeNull();

    const disclosure = screen.getByTestId('sales-document-technical-details');
    expect(disclosure).not.toHaveAttribute('open');
    expect(screen.getByText('Technical details (1)')).toBeInTheDocument();
    expect(within(disclosure).getByText('Document')).toBeInTheDocument();
    expect(within(disclosure).queryByText('FV/2026/06/001')).toBeNull();
  });
});

/** The element the page hands in for the key/value list (on the order page: its "Technical data" section, #4380). */
function addTechnicalHost(): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  technicalHosts.push(host);
  return host;
}

describe('SalesDocumentPanel — "Why this kind?" (#3186)', () => {
  it('renders the disclosure, closed by default, naming the rule and the connection, on a fiscal receipt', async () => {
    renderWithProviders(
      <SalesDocumentPanel technicalSlot={null}
        order={{
          ...order,
          salesDocument: {
            orderId: ORDER_ID,
            documentKind: 'fiscal-receipt',
            document: null,
            blockReason: null,
            unresolvedReason: null,
            blockDetail: null,
            otherRecords: [],
            matchedRule: {
              id: 'rule-1',
              country: 'PL',
              conditions: [
                { field: 'buyerHasTaxId', op: 'eq', boolValue: true },
                { field: 'orderTotalGross', op: 'lt', amount: '450.00', currency: 'PLN' },
              ],
              documentKind: 'fiscal-receipt',
              connectionId: FISCAL_CONN_ID,
            },
          },
        }}
      />,
      {
        apiClient: createMockApiClient({
          connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
          fiscalization: { listForOrder: vi.fn().mockResolvedValue([makeFiscalRecord()]) },
        }),
        ...adminSession,
      },
    );

    await screen.findByText('1/2026/08/14');

    const summary = screen.getByText('Why this kind?');
    // Native <details>: closed-by-default is the `open` attribute's absence,
    // not the content leaving the DOM (its content stays in the tree either
    // way — only its rendering is gated by the browser's UA stylesheet).
    expect(summary.closest('details')).not.toHaveAttribute('open');

    const user = userEvent.setup();
    await user.click(summary);
    expect(summary.closest('details')).toHaveAttribute('open');

    const sentence = screen.getByTestId('sales-document-matched-rule');
    expect(sentence.textContent).toMatch(/Matched the PL rule/i);
    expect(sentence.textContent).toMatch(/has a tax ID/i);
    expect(sentence.textContent).toMatch(/fiscal receipt/i);
    expect(sentence.textContent).toContain(fiscalConnection.name);
  });

  it('is absent when no rule decided the order\'s kind (e.g. a manually issued document)', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([makeFiscalRecord()]) },
      }),
      ...adminSession,
    });

    await screen.findByText('1/2026/08/14');

    expect(screen.queryByText('Why this kind?')).toBeNull();
  });
});

describe('SalesDocumentPanel — state 2: empty + gate-block reason', () => {
  it('shows the ambiguous-no-primary reason, distinct from a write-path refusal', async () => {
    const a = { ...invoicingConnection, id: 'conn_aaa', name: 'Alpha' };
    const b = { ...invoicingConnection, id: 'conn_zzz', name: 'Zeta' };
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([b, a]) },
        invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
      }),
      ...adminSession,
    });
    expect(
      await screen.findByText(/Automatic invoicing is off for this order/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /issue invoice/i })).toBeDisabled();
    expect(screen.getByRole('link', { name: /set a primary/i })).toHaveAttribute(
      'href',
      '/connections/conn_aaa/edit',
    );
    // Never confused with the cross-kind blocked copy.
    expect(screen.queryByText(/would create a second document/i)).toBeNull();
  });

  it('renders fiscal-receipt-flavored copy for a persisted block when the candidate pool is fiscal-only (#2156)', async () => {
    renderWithProviders(
      <SalesDocumentPanel technicalSlot={null}
        order={{ ...order, salesDocumentBlockReason: 'trigger-model-manual' }}
      />,
      {
        apiClient: createMockApiClient({
          connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
          invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
          fiscalization: { listForOrder: vi.fn().mockResolvedValue([]) },
        }),
        ...adminSession,
      },
    );
    // The card's own chrome names the "on request" stage; the reason's sentence is
    // what must stay receipt-flavoured.
    const reason = await screen.findByText(/registers receipts by hand/i);
    expect(reason.textContent).not.toMatch(/invoice/i);
  });

  it('renders neutral copy when the candidate pool spans both kinds (#2156)', async () => {
    renderWithProviders(
      <SalesDocumentPanel technicalSlot={null}
        order={{ ...order, salesDocumentBlockReason: 'trigger-model-manual' }}
      />,
      {
        apiClient: createMockApiClient({
          connections: {
            list: vi.fn().mockResolvedValue([invoicingConnection, fiscalConnection]),
          },
          invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
          fiscalization: { listForOrder: vi.fn().mockResolvedValue([]) },
        }),
        ...adminSession,
      },
    );
    expect(await screen.findByText(/issues sales documents by hand/i)).toBeInTheDocument();
  });
});

describe('SalesDocumentPanel — state 3: register-receipt blocked by an existing invoice', () => {
  it('offers no receipt action and no separate warning box (#2561, #3766)', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection, fiscalConnection]) },
        invoicing: { getForOrder: vi.fn().mockResolvedValue(makeInvoice()) },
      }),
      ...adminSession,
    });
    expect(await screen.findByText('FV/2026/06/001')).toBeInTheDocument();
    // #3766 — the "This order already has a document" warning is gone: the
    // filled slot offers no receipt action, so it described a refusal of a
    // control the operator could not reach.
    expect(screen.queryByTestId('one-document-guard')).toBeNull();
    expect(screen.queryByText(/This order already has a document/i)).toBeNull();
    // #2561 — the override is unreachable from a state that already carries a
    // document, so there is no disabled "Register receipt" button here at all.
    expect(screen.queryByRole('button', { name: 'Register receipt' })).toBeNull();
  });

  it('keeps the issuing connection and the one-document rule in the bottom disclosure, with no box (#3766)', async () => {
    const { container } = renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection, fiscalConnection]) },
        invoicing: { getForOrder: vi.fn().mockResolvedValue(makeInvoice()) },
      }),
      ...adminSession,
    });
    expect(await screen.findByText('FV/2026/06/001')).toBeInTheDocument();

    expect(container.querySelector('.invoice-connection-lock')).toBeNull();
    const disclosure = screen.getByTestId('invoice-why-this-document');
    expect(disclosure).toHaveTextContent(/Issued by Subiekt GT\./);
    expect(disclosure).toHaveTextContent(/One sale gets one document/);
    const slot = disclosure.closest('.doc-slot');
    expect(slot?.lastElementChild).toBe(disclosure);
  });

  it('does NOT block when the existing invoice is a retryable rejected failure', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection, fiscalConnection]) },
        invoicing: {
          getForOrder: vi
            .fn()
            .mockResolvedValue(makeInvoice({ status: 'failed', failureMode: 'rejected' })),
        },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([]) },
      }),
      ...adminSession,
    });
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(screen.queryByText(/would create a second document/i)).toBeNull();
  });
});

describe('SalesDocumentPanel — state 4: issue-invoice blocked by an existing receipt', () => {
  it('offers no invoice action and no separate warning box (#2561, #3766)', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection, fiscalConnection]) },
        invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([makeFiscalRecord()]) },
      }),
      ...adminSession,
    });
    expect(await screen.findByText('1/2026/08/14')).toBeInTheDocument();
    // #3766 — no separate warning box; the slot simply offers no invoice action.
    expect(screen.queryByTestId('one-document-guard')).toBeNull();
    // #2561 — no disabled "Issue invoice" button when a document already exists.
    expect(screen.queryByRole('button', { name: 'Issue invoice' })).toBeNull();
  });
});

describe('SalesDocumentPanel — manual actions when nothing is blocked', () => {
  it('issues an invoice on the single candidate connection', async () => {
    const issue = vi.fn().mockResolvedValue(makeInvoice({ status: 'pending' }));
    const user = userEvent.setup();
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()), issue },
      }),
      ...adminSession,
    });
    await user.click(await screen.findByRole('button', { name: /issue invoice/i }));
    await waitFor(() =>
      expect(issue).toHaveBeenCalledWith({
        connectionId: INVOICE_CONN_ID,
        orderId: ORDER_ID,
        documentType: 'invoice',
      }),
    );
  });

  it('registers a fiscal receipt on the single candidate connection', async () => {
    const register = vi.fn().mockResolvedValue(makeFiscalRecord({ status: 'pending' }));
    const user = userEvent.setup();
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([]), register },
      }),
      ...adminSession,
    });
    await user.click(await screen.findByRole('button', { name: 'Register receipt' }));
    await waitFor(() =>
      expect(register).toHaveBeenCalledWith({ connectionId: FISCAL_CONN_ID, orderId: ORDER_ID }),
    );
  });
});

describe('SalesDocumentPanel - connection missing a setting (#3772)', () => {
  const SETUP_REASON =
    'This connection has no seller tax number set, which every invoice requires. Set it on the connection and re-issue.';
  const setupRefusal = (): ApiError =>
    new ApiError(SETUP_REASON, 422, {
      message: SETUP_REASON,
      code: 'INVOICE_ISSUE_REJECTED',
      params: { failureCode: 'connection-setup-incomplete' },
      error: 'InvoiceIssueRejected',
      failureCode: 'connection-setup-incomplete',
      failureReason: SETUP_REASON,
    });
  const failedRecord = makeInvoice({
    status: 'failed',
    failureMode: 'rejected',
    failureCode: 'connection-setup-incomplete',
    failureReason: SETUP_REASON,
    providerInvoiceNumber: null,
  });

  it('answers in place, without a toast, by re-reading the failed attempt', async () => {
    const getForOrder = vi.fn().mockRejectedValueOnce(notFound()).mockResolvedValue(failedRecord);
    const issue = vi.fn().mockRejectedValue(setupRefusal());
    const user = userEvent.setup();
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder, issue },
      }),
      ...adminSession,
    });
    await user.click(await screen.findByRole('button', { name: /issue invoice/i }));

    const alert = await screen.findByTestId('invoice-setup-incomplete');
    expect(alert).toHaveTextContent('Subiekt GT is not set up to issue invoices');
    expect(alert).toHaveTextContent(SETUP_REASON);
    expect(screen.getByRole('link', { name: 'Open connection settings' })).toHaveAttribute(
      'href',
      `/connections/${INVOICE_CONN_ID}/edit`,
    );
    expect(document.querySelector('.toast__title')).toBeNull();
    expect(liveAnnouncement()).toBe('The connection is missing a setting.');
  });

  it('still names the setting after a reload, from the stored record alone', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder: vi.fn().mockResolvedValue(failedRecord) },
      }),
      ...adminSession,
    });
    expect(await screen.findByTestId('invoice-setup-incomplete')).toHaveTextContent(SETUP_REASON);
    expect(screen.getByText(/Retry once the connection is saved/)).toBeInTheDocument();
  });

  it('keeps the toast for any other failure, and re-reads the record as well', async () => {
    const getForOrder = vi.fn().mockRejectedValue(notFound());
    const issue = vi.fn().mockRejectedValue(
      new ApiError('The invoicing provider rejected the request.', 422, {
        message: 'The invoicing provider rejected the request.',
        code: 'INVOICE_ISSUE_REJECTED',
        params: { failureCode: 'provider-rejected' },
        error: 'InvoiceIssueRejected',
        failureCode: 'provider-rejected',
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder, issue },
      }),
      ...adminSession,
    });
    await user.click(await screen.findByRole('button', { name: /issue invoice/i }));
    expect(await findToastTitle('Could not issue invoice')).toBeInTheDocument();
    await waitFor(() => expect(getForOrder.mock.calls.length).toBeGreaterThan(1));
  });
});

describe('SalesDocumentPanel - provider refused a connection setting', () => {
  const TIN_REASON =
    'The seller tax number on this connection is not the one registered with your eparagony account. Correct it in the connection settings, then retry (code 41).';
  const failedRecord = makeInvoice({
    status: 'failed',
    failureMode: 'rejected',
    failureCode: 'connection-setting-rejected',
    failureReason: TIN_REASON,
    providerInvoiceNumber: null,
  });

  it('names the refused setting and links to the connection, without a toast', async () => {
    const getForOrder = vi.fn().mockRejectedValueOnce(notFound()).mockResolvedValue(failedRecord);
    const issue = vi.fn().mockRejectedValue(
      new ApiError(TIN_REASON, 422, {
        message: TIN_REASON,
        code: 'INVOICE_ISSUE_REJECTED',
        params: { failureCode: 'connection-setting-rejected' },
        error: 'InvoiceIssueRejected',
        failureCode: 'connection-setting-rejected',
        failureReason: TIN_REASON,
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder, issue },
      }),
      ...adminSession,
    });
    await user.click(await screen.findByRole('button', { name: /issue invoice/i }));

    const alert = await screen.findByTestId('invoice-setup-incomplete');
    expect(alert).toHaveTextContent('Subiekt GT refused a setting on this connection');
    expect(alert).toHaveTextContent(TIN_REASON);
    expect(screen.getByRole('link', { name: 'Open connection settings' })).toHaveAttribute(
      'href',
      `/connections/${INVOICE_CONN_ID}/edit`,
    );
    // The provider DID say no, so the setup-only hint claiming nothing was sent must not appear.
    expect(screen.queryByText(/Nothing was sent to the provider/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(document.querySelector('.toast__title')).toBeNull();
    // The screen-reader announcement follows the code like the Alert title
    // does: the provider REFUSED this setting, it is not missing.
    expect(liveAnnouncement()).toBe('The provider refused a setting on this connection.');
  });

  it('shows the stored provider reason beside the fixed copy of an order-side rejection', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: {
          getForOrder: vi.fn().mockResolvedValue(
            makeInvoice({
              status: 'failed',
              failureMode: 'rejected',
              failureCode: 'provider-rejected',
              failureReason: 'The provider rejected the document (code 57).',
              providerInvoiceNumber: null,
            }),
          ),
        },
      }),
      ...adminSession,
    });
    expect(await screen.findByTestId('invoice-failure-reason')).toHaveTextContent(
      'Provider response: The provider rejected the document (code 57).',
    );
    expect(screen.queryByTestId('invoice-setup-incomplete')).not.toBeInTheDocument();
  });

  it.each([
    ['connection-setup-incomplete', 'This connection has no seller tax number set. Set it on the connection and re-issue.'],
    ['connection-setting-rejected', TIN_REASON],
  ] as const)(
    'shows the stored reason once when it is the headline (%s)',
    async (failureCode, reason) => {
      renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
        apiClient: createMockApiClient({
          connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
          invoicing: {
            getForOrder: vi.fn().mockResolvedValue(
              makeInvoice({
                status: 'failed',
                failureMode: 'rejected',
                failureCode,
                failureReason: reason,
                providerInvoiceNumber: null,
              }),
            ),
          },
        }),
        ...adminSession,
      });
      expect(await screen.findByTestId('invoice-setup-incomplete')).toHaveTextContent(reason);
      expect(screen.queryByTestId('invoice-failure-reason')).not.toBeInTheDocument();
      expect(occurrences(reason)).toBe(1);
    },
  );

  it('does not repeat a stored reason that is word for word the fixed headline', async () => {
    const HEADLINE =
      'The provider rejected the document. Check the order’s data, then retry. Nothing was issued.';
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: {
          getForOrder: vi.fn().mockResolvedValue(
            makeInvoice({
              status: 'failed',
              failureMode: 'rejected',
              failureCode: 'provider-rejected',
              failureReason: HEADLINE,
              providerInvoiceNumber: null,
            }),
          ),
        },
      }),
      ...adminSession,
    });
    expect(await screen.findByText(HEADLINE)).toBeInTheDocument();
    expect(screen.queryByTestId('invoice-failure-reason')).not.toBeInTheDocument();
    expect(occurrences(HEADLINE)).toBe(1);
  });
});

describe('SalesDocumentPanel — resend to KSeF (#2763 review)', () => {
  const rejected = makeInvoice({ regulatoryStatus: 'rejected' });

  function renderRejected(resendToAuthority: (invoiceId: string) => Promise<InvoiceRecord>): void {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder: vi.fn().mockResolvedValue(rejected), resendToAuthority },
      }),
      ...adminSession,
    });
  }

  it('reports a 501 as a structural refusal, not a transient failure worth retrying', async () => {
    const user = userEvent.setup();
    const resendToAuthority = vi
      .fn()
      .mockRejectedValue(new ApiError('Not Implemented', 501, { message: 'Not Implemented' }));
    renderRejected(resendToAuthority);

    await user.click(await screen.findByRole('button', { name: 'Resend to KSeF' }));
    // The structural-refusal distinction must reach a visible surface, not
    // only the sr-only live region — a toast, matching this file's other
    // seven mutations.
    expect(await findToastTitle('Cannot resend')).toBeInTheDocument();
    await findToastDescription(/cannot re-send a document; issue a correction instead/i);
    expect(screen.queryByText(/The resend could not be sent\./i)).toBeNull();
  });

  it('keeps the generic message for any other failure', async () => {
    const user = userEvent.setup();
    const resendToAuthority = vi
      .fn()
      .mockRejectedValue(new ApiError('Service Unavailable', 503, { message: 'Service Unavailable' }));
    renderRejected(resendToAuthority);

    await user.click(await screen.findByRole('button', { name: 'Resend to KSeF' }));
    expect(await findToastTitle('Resend failed')).toBeInTheDocument();
    await findToastDescription(/The resend could not be sent\./i);
    expect(screen.queryByText(/cannot re-send a document/i)).toBeNull();
  });
});

describe('SalesDocumentPanel - reconcile outcomes (#2522/#2583)', () => {
  const inDoubt = makeFiscalRecord({
    status: 'failed',
    failureMode: 'in-doubt',
    failureReason: 'The provider did not confirm the registration.',
    registeredAt: null,
    documentReference: null,
  });

  type ReconcileFn = (id: string) => Promise<ReconcileFiscalRegistrationResult>;

  function renderInDoubt(reconcile: ReconcileFn): void {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: {
          listForOrder: vi.fn().mockResolvedValue([inDoubt]),
          reconcile,
        },
      }),
      ...adminSession,
    });
  }

  it('never renders a retry control beside an in-doubt registration (#3187 acceptance)', async () => {
    // A fiscal registration is a legal event; retrying one OpenLinker cannot
    // account for is how a sale gets registered twice. "Look it up" is the
    // only action offered here ("Check with the provider") — "Register receipt" (the rejected-state
    // retry) must not coexist with it.
    renderInDoubt(vi.fn());

    await screen.findByRole('button', { name: 'Check with the provider' });
    expect(screen.queryByRole('button', { name: 'Register receipt' })).toBeNull();
  });

  it('reports still-unknown as an unsettled check, naming no cause for it', async () => {
    // Two things must both hold. It must not fall through to the "cannot be
    // looked up automatically" arm, which is false - the check worked and
    // simply did not settle. And it must not claim the provider holds the
    // sale: the same outcome covers an answer OpenLinker could not read,
    // where nothing about the provider is known.
    const reconcile = vi
      .fn()
      .mockResolvedValue({ outcome: 'still-unknown', record: inDoubt });
    const user = userEvent.setup();
    renderInDoubt(reconcile);

    await user.click(await screen.findByRole('button', { name: 'Check with the provider' }));

    expect(await findToastTitle('Still not confirmed')).toBeInTheDocument();
    await findToastDescription(/did not confirm a registration/i);
    expect(screen.queryByText(/cannot be queried by OpenLinker/i)).toBeNull();
    expect(screen.queryByText(/has the sale/i)).toBeNull();
    expect(screen.queryByText(/has not registered it yet/i)).toBeNull();
  });

  it('does not say the provider holds nothing when it reports no registration', async () => {
    // `not-found` also answers for an eparagony document the provider HOLDS and
    // reports failed, so the copy is about the registration and nothing else.
    const reconcile = vi.fn().mockResolvedValue({ outcome: 'not-found', record: inDoubt });
    const user = userEvent.setup();
    renderInDoubt(reconcile);

    await user.click(await screen.findByRole('button', { name: 'Check with the provider' }));

    expect(await findToastTitle('No registration found')).toBeInTheDocument();
    // The literal string this epic names as its motivating defect.
    expect(screen.queryByText('Still not found')).toBeNull();
  });

  it('keeps the cannot-be-queried copy for `unsupported` alone', async () => {
    const reconcile = vi.fn().mockResolvedValue({ outcome: 'unsupported', record: inDoubt });
    const user = userEvent.setup();
    renderInDoubt(reconcile);

    await user.click(await screen.findByRole('button', { name: 'Check with the provider' }));

    expect(await findToastTitle('Cannot be looked up automatically')).toBeInTheDocument();
  });
});

// Ported from the pre-#2160 `order-invoice-panel.test.tsx` (#2254): the panel
// that rendered these was folded into `SalesDocumentPanel`, so the coverage
// moved with the behaviour rather than being dropped with the file.
describe('SalesDocumentPanel — shipping split preview (#2254)', () => {
  /** An order whose snapshot carries line rates and a shipping charge. */
  function orderWithBasket(
    lines: { id: string; rate: string | null; price: number; quantity: number }[],
    shipping: number,
  ): OrderRecord {
    const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
    return {
      ...order,
      orderSnapshot: {
        items: lines.map((line) => ({
          id: line.id,
          productId: `prod_${line.id}`,
          quantity: line.quantity,
          price: line.price,
          name: `Item ${line.id}`,
          taxRate: line.rate,
        })),
        // A COMPLETE totals object (#2260 review): the panel reads totals through
        // `parseOrderSnapshot`, whose schema requires every field. A fixture
        // missing `subtotal`/`tax` used to pass only because the panel bypassed
        // its own validator with a cast.
        totals: { subtotal, tax: 0, shipping, total: subtotal + shipping, currency: 'PLN' },
      },
    };
  }

  function renderPanel(record: OrderRecord): void {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={record} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
      }),
      ...adminSession,
    });
  }

  it('previews parts that add up to the shipping the buyer paid', async () => {
    // 10 across three equal-gross rates does not divide into cents. The document
    // puts the remainder on the largest part; the preview must say the same,
    // or the operator reads a split that is a cent short of what was charged.
    renderPanel(
      orderWithBasket(
        [
          { id: 'a', rate: '23', price: 100, quantity: 1 },
          { id: 'b', rate: '8', price: 100, quantity: 1 },
          { id: 'c', rate: '5', price: 100, quantity: 1 },
        ],
        10,
      ),
    );

    const notice = await screen.findByText(/Shipping is split across the rates/i);
    const text = notice.textContent ?? '';
    expect(text).toContain(`${formatAmount(3.34, 'PLN')} at 23%`);
    expect(text).toContain(`${formatAmount(3.33, 'PLN')} at 8%`);
    expect(text).toContain(`${formatAmount(3.33, 'PLN')} at 5%`);
    expect(3.34 + 3.33 + 3.33).toBeCloseTo(10, 2);
  });

  it('weights the split by gross when the source priced the lines net (#3909)', async () => {
    // Net weights are 100 : 100 (an even 5 / 5), gross weights are 123 : 108,
    // which splits 10 as 5.32 / 4.68. The preview must follow core and use gross.
    const record: OrderRecord = {
      ...order,
      orderSnapshot: {
        items: [
          { id: 'a', productId: 'p_a', quantity: 1, price: 100, unitPriceGross: 123, name: 'A', taxRate: '23' },
          { id: 'b', productId: 'p_b', quantity: 1, price: 100, unitPriceGross: 108, name: 'B', taxRate: '8' },
        ],
        totals: {
          subtotal: 200,
          tax: 31,
          shipping: 8.13,
          shippingGross: 10,
          total: 241,
          currency: 'PLN',
          taxTreatment: 'exclusive',
        },
      },
    };
    renderPanel(record);

    const text = (await screen.findByText(/Shipping is split across the rates/i)).textContent ?? '';
    expect(text).toContain(`${formatAmount(5.32, 'PLN')} at 23%`);
    expect(text).toContain(`${formatAmount(4.68, 'PLN')} at 8%`);
  });

  it('names the delivery lines from the source connection config (#3909)', async () => {
    const sourceConnection: Connection = {
      ...sampleConnection,
      id: 'conn_src',
      config: {
        deliveryOnDocuments: {
          countries: {
            PL: { name: 'Dostawa', rate: 'goods', freeDelivery: 'omit', rateFormat: 'plain' },
          },
        },
      },
    };
    const record: OrderRecord = {
      ...orderWithBasket(
        [
          { id: 'a', rate: '23', price: 100, quantity: 1 },
          { id: 'b', rate: '8', price: 100, quantity: 1 },
        ],
        10,
      ),
    };
    record.orderSnapshot = {
      ...record.orderSnapshot,
      shippingAddress: {
        firstName: 'A',
        lastName: 'B',
        address1: 'x',
        city: 'y',
        postalCode: '00-001',
        country: 'PL',
      },
    };
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={record} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([sourceConnection, invoicingConnection]) },
        invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
      }),
      ...adminSession,
    });

    const text = (await screen.findByText(/Shipping is split across the rates/i)).textContent ?? '';
    // An invoice carries no rate suffix in the name.
    expect(text).toContain('Dostawa: ');
    expect(text).not.toContain('Dostawa 23%');
  });

  it('renders an exemption code without a percent suffix', async () => {
    renderPanel(
      orderWithBasket(
        [
          { id: 'a', rate: 'zw', price: 100, quantity: 1 },
          { id: 'b', rate: '23', price: 100, quantity: 1 },
        ],
        10,
      ),
    );

    const notice = await screen.findByText(/Shipping is split across the rates/i);
    const text = notice.textContent ?? '';
    expect(text).toContain(`${formatAmount(5, 'PLN')} at zw`);
    expect(text).not.toContain('zw%');
  });

  it('waits instead of splitting when a line has no rate', async () => {
    renderPanel(
      orderWithBasket(
        [
          { id: 'a', rate: '23', price: 100, quantity: 1 },
          { id: 'b', rate: null, price: 100, quantity: 1 },
        ],
        10,
      ),
    );

    expect(await screen.findByText(/Shipping is waiting with the document/i)).toBeInTheDocument();
    expect(screen.queryByText(/Shipping is split across the rates/i)).toBeNull();
  });

  it('renders no preview when the whole basket is at one rate', async () => {
    renderPanel(
      orderWithBasket(
        [
          { id: 'a', rate: '23', price: 100, quantity: 1 },
          { id: 'b', rate: '23', price: 50, quantity: 2 },
        ],
        10,
      ),
    );

    expect(await screen.findByRole('button', { name: /issue invoice/i })).toBeInTheDocument();
    expect(screen.queryByText(/Shipping is split across the rates/i)).toBeNull();
    expect(screen.queryByText(/Shipping is waiting with the document/i)).toBeNull();
  });

  it('closes the manual issue path when the gate recorded a missing rate', async () => {
    // #2254 epic F2: every other block reason means "auto-issue did not happen"
    // and issuing by hand is legitimate; this one means "this cannot be issued",
    // so a live button over the refusal would invite a known failure.
    const blocked: OrderRecord = {
      ...orderWithBasket([{ id: 'a', rate: null, price: 100, quantity: 1 }], 0),
      salesDocumentBlockReason: 'missing-tax-rate',
    };
    renderPanel(blocked);

    expect(await screen.findByRole('button', { name: /issue invoice/i })).toBeDisabled();
    expect(screen.getByText(/no tax rate on 1 line/i)).toBeInTheDocument();
    // The HREF, not just the text (#2260 review): the products list filters on
    // `taxRateState`, and the old `taxRate` param landed on the unfiltered
    // catalogue with no signal the filter had been dropped.
    expect(screen.getByRole('link', { name: /Fix and re-check/i })).toHaveAttribute(
      'href',
      '/products?taxRateState=missing',
    );
  });
});

describe('SalesDocumentPanel - delivery-charge rate block (#2260 review)', () => {
  /**
   * The gate's second refusal shape: every product line HAS a rate, but the
   * delivery charge cannot be attributed to one (here, lines grossing zero while
   * delivery is charged). There is no rate-less line to name, so the panel must
   * not claim one - and the disabled control still needs a reason beside it.
   */
  function deliveryBlockedOrder(): OrderRecord {
    return {
      ...order,
      orderSnapshot: {
        items: [
          {
            id: 'a',
            productId: 'prod_a',
            quantity: 1,
            price: 0,
            name: 'Free sample',
            taxRate: '23',
          },
        ],
        totals: { subtotal: 0, tax: 0, shipping: 10, total: 10, currency: 'PLN' },
      },
      salesDocumentBlockReason: 'missing-tax-rate',
      salesDocumentBlockDetail:
        'the shipping charge cannot be attributed to a tax rate (1 product line(s), none with a usable amount)',
    };
  }

  it('never tells the operator a line has no rate when every line has one', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={deliveryBlockedOrder()} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
      }),
      ...adminSession,
    });

    expect(
      await screen.findByText(/Not invoiced: the delivery charge has no tax rate\./i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/line has no tax rate/i)).toBeNull();
    expect(screen.queryByText(/lines have no tax rate/i)).toBeNull();
    expect(screen.queryByText(/Some lines/i)).toBeNull();
  });

  it('states the refusal beside the disabled Issue button, and does not point at the catalogue', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={deliveryBlockedOrder()} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
      }),
      ...adminSession,
    });

    expect(await screen.findByRole('button', { name: /issue invoice/i })).toBeDisabled();
    expect(screen.getByText(/no tax rate for the delivery charge/i)).toBeInTheDocument();
    // A delivery charge with nowhere to sit is not fixed in the catalogue.
    expect(screen.queryByRole('link', { name: /Fix and re-check/i })).toBeNull();
  });
});

describe('SalesDocumentPanel - receipt path, missing rate (#2255/#2252)', () => {
  function renderFiscal(record: OrderRecord): void {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={record} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([]) },
      }),
      ...adminSession,
    });
  }

  const rateLessBasket: OrderRecord = {
    ...order,
    orderSnapshot: {
      items: [
        { id: 'a', productId: 'prod_a', quantity: 1, price: 100, name: 'Blue mug', taxRate: null },
      ],
      totals: { subtotal: 100, tax: 0, shipping: 0, total: 100, currency: 'PLN' },
    },
    salesDocumentBlockReason: 'missing-tax-rate',
  };

  const deliveryOnlyGap: OrderRecord = {
    ...order,
    orderSnapshot: {
      items: [
        { id: 'a', productId: 'prod_a', quantity: 1, price: 0, name: 'Free sample', taxRate: '23' },
      ],
      totals: { subtotal: 0, tax: 0, shipping: 10, total: 10, currency: 'PLN' },
    },
    salesDocumentBlockReason: 'missing-tax-rate',
  };

  it('disables Register receipt and says why for a rate-less line', async () => {
    renderFiscal(rateLessBasket);

    expect(await screen.findByRole('button', { name: 'Register receipt' })).toBeDisabled();
    expect(screen.getByText(/Not registered: 1 line has no tax rate\./i)).toBeInTheDocument();
    expect(screen.getByText(/tax letter is not used to fill the gap/i)).toBeInTheDocument();
  });

  it('never disables Register receipt with nothing beside it', async () => {
    // The button is disabled on the reason alone, so the alert must render for
    // EVERY shape of that reason - including the one with no rate-less line.
    renderFiscal(deliveryOnlyGap);

    expect(await screen.findByRole('button', { name: 'Register receipt' })).toBeDisabled();
    // Rendered twice on this pool - once as the empty-state block reason, once
    // beside the control - and both say the same true thing.
    expect(
      screen.getAllByText(/Not registered: the delivery charge has no tax rate\./i).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/line has no tax rate/i)).toBeNull();
  });

  it('leaves Register receipt live when no rate is missing', async () => {
    renderFiscal({ ...rateLessBasket, salesDocumentBlockReason: null });

    expect(await screen.findByRole('button', { name: 'Register receipt' })).toBeEnabled();
    expect(screen.queryByText(/has no tax rate/i)).toBeNull();
  });
});

describe('SalesDocumentPanel — asynchronous registration (#2527)', () => {
  it('shows the in-flight state when the order is reopened before any record exists', async () => {
    // The window between the request being accepted and the job running. It has
    // no record in it, so before #2526 this fell through to the empty state and
    // offered to register the sale a second time.
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: {
          listForOrder: vi.fn().mockResolvedValue([]),
          getProgress: vi
            .fn()
            .mockResolvedValue({ progress: 'queued', record: null, inFlight: null }),
        },
      }),
      ...adminSession,
    });

    expect(
      await screen.findByText(/Registering with the provider/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Register receipt' })).toBeNull();
  });

  it('states that the work continues, and never asks anyone to keep the page open', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: {
          listForOrder: vi.fn().mockResolvedValue([makeFiscalRecord({ status: 'registering' })]),
          getProgress: vi.fn().mockResolvedValue({
            progress: 'running',
            record: makeFiscalRecord({ status: 'registering' }),
            inFlight: null,
          }),
        },
      }),
      ...adminSession,
    });

    const notice = await screen.findByText(/This continues if you leave the page/);
    expect(notice).toBeInTheDocument();
    // The claim that was true before the work moved off the request, and is now
    // false in the other direction.
    expect(screen.queryByText(/keep this page open/i)).toBeNull();
    expect(screen.queryByText(/close/i)).toBeNull();
  });

  it('says nothing reached the provider only where that is true', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: {
          listForOrder: vi.fn().mockResolvedValue([makeFiscalRecord({ status: 'pending' })]),
          getProgress: vi.fn().mockResolvedValue({
            progress: 'stalled',
            record: makeFiscalRecord({ status: 'pending' }),
            inFlight: null,
          }),
        },
      }),
      ...adminSession,
    });

    expect(await screen.findByText('Nothing is running for this receipt')).toBeInTheDocument();
    // A `pending` record was written before any outbound call and never
    // claimed, so the absence is provable here.
    expect(screen.getByText(/stopped before it reached the provider/)).toBeInTheDocument();
  });

  it('never claims an absence for an attempt that may already have reached the provider', async () => {
    // A `registering` record whose claim expired is a crashed attempt: the
    // process died, and a dead socket says nothing about whether the request
    // was processed. This is the one path into "nothing is running" where an
    // absence cannot be asserted.
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: {
          listForOrder: vi.fn().mockResolvedValue([makeFiscalRecord({ status: 'registering' })]),
          getProgress: vi.fn().mockResolvedValue({
            progress: 'interrupted',
            record: makeFiscalRecord({ status: 'registering' }),
            inFlight: null,
          }),
        },
      }),
      ...adminSession,
    });

    expect(await screen.findByText('An attempt stopped without an answer')).toBeInTheDocument();
    expect(screen.getByText(/cannot tell whether the provider registered/)).toBeInTheDocument();
    expect(screen.queryByText(/nothing was registered/i)).toBeNull();
    expect(screen.queryByText(/before it reached the provider/i)).toBeNull();
  });

  it('polls the progress read for the (order, connection) pair the key is built from', async () => {
    const getProgress = vi
      .fn()
      .mockResolvedValue({ progress: 'queued', record: null, inFlight: null });
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([]), getProgress },
      }),
      ...adminSession,
    });

    await waitFor(() => expect(getProgress).toHaveBeenCalledWith(ORDER_ID, FISCAL_CONN_ID));
  });
});

describe('SalesDocumentPanel — header agrees with body (#2527)', () => {
  it('should not badge a queued registration as not registered', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: {
          listForOrder: vi.fn().mockResolvedValue([]),
          getProgress: vi
            .fn()
            .mockResolvedValue({ progress: 'queued', record: null, inFlight: null }),
        },
      }),
      ...adminSession,
    });

    expect(await screen.findByText(/Registering with the provider/)).toBeInTheDocument();
  });

  it('should still report a request that stopped before any record existed', async () => {
    // A job that gave up before `register` wrote a row. Without the slot
    // opening on this the panel falls through to the empty state and says
    // nothing about the stopped request at all.
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: {
          listForOrder: vi.fn().mockResolvedValue([]),
          getProgress: vi
            .fn()
            .mockResolvedValue({ progress: 'stalled', record: null, inFlight: null }),
        },
      }),
      ...adminSession,
    });

    expect(await screen.findByText('Nothing is running for this receipt')).toBeInTheDocument();
  });
});

describe('SalesDocumentPanel — the gates that decide whether a write control renders', () => {
  // ── contended (#2559) ────────────────────────────────────────────────────
  it('should report a refused second attempt as in-progress-elsewhere, not as a failure', async () => {
    const user = userEvent.setup();
    const register = vi
      .fn()
      .mockRejectedValue(
        new ApiError('Another attempt is in flight', 409, { message: 'in flight' }),
      );
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([]), register },
      }),
      ...adminSession,
    });

    await user.click(await screen.findByRole('button', { name: /register receipt/i }));

    expect(
      await screen.findByText('Another attempt is already running'),
    ).toBeInTheDocument();
    // The headline follows, and carries no elapsed counter: `SalesDocumentInFlight`
    // is a lower bound on elapsed time, never a completion estimate (#2559).
    await waitFor(() =>
      expect(document.querySelector('.document-headline__word')?.textContent).toContain(
        'In progress elsewhere',
      ),
    );
    // A 409 is the exactly-once claim working, not a failed request.
    expect(screen.queryByText(/Could not register receipt/i)).toBeNull();
  });

  // ── canOverride (#2561) ──────────────────────────────────────────────────
  it('should hide the manual issue control from a non-admin session outside demo mode', async () => {
    const operator = createAuthenticatedSessionAdapter({
      id: 'user_2',
      username: 'operator',
      email: null,
      // Every invoicing permission, but not the admin role the write path
      // (`@Roles('admin')`) actually gates on.
      role: 'operator',
      permissions: [...PermissionValues],
    });
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection, fiscalConnection]) },
        invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([]) },
      }),
      sessionAdapter: operator,
    });

    // The panel carries no title of its own: the column heading above it names it (#4380).
    await waitFor(() => expect(document.querySelectorAll('.sales-document-panel')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /issue invoice/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /register receipt/i })).toBeNull();
  });

  it('should offer the manual issue control to an admin session on the same order', async () => {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection, fiscalConnection]) },
        invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([]) },
      }),
      ...adminSession,
    });

    expect(await screen.findByRole('button', { name: /issue invoice/i })).toBeInTheDocument();
  });

  // ── hardBlockedNoAction (#2560) ──────────────────────────────────────────
  it('should hide the action entirely for a hard block, rather than offering one that would refuse', async () => {
    renderWithProviders(
      <SalesDocumentPanel technicalSlot={null}
        order={{ ...order, salesDocumentBlockReason: 'missing-required-tax-id' }}
      />,
      {
        apiClient: createMockApiClient({
          connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
          invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
        }),
        ...adminSession,
      },
    );

    expect(
      await screen.findByText(/cannot be issued without the buyer tax ID/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /issue invoice/i })).toBeNull();
  });

  it('should keep a disabled-with-reason control for missing-tax-rate rather than hiding it', async () => {
    // The one carve-out: this reason already closes the action through its own
    // refusal copy, which names the rate-less lines. Hiding it too would drop
    // that information.
    renderWithProviders(
      <SalesDocumentPanel technicalSlot={null} order={{ ...order, salesDocumentBlockReason: 'missing-tax-rate' }} />,
      {
        apiClient: createMockApiClient({
          connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
          invoicing: { getForOrder: vi.fn().mockRejectedValue(notFound()) },
        }),
        ...adminSession,
      },
    );

    expect(await screen.findByRole('button', { name: /issue invoice/i })).toBeDisabled();
  });
});

describe('SalesDocumentPanel — invoice in-doubt (#3766)', () => {
  it('renders one notice and no connection lock box', async () => {
    const { container } = renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([invoicingConnection]) },
        invoicing: {
          getForOrder: vi.fn().mockResolvedValue(
            makeInvoice({
              status: 'failed',
              failureMode: 'in-doubt',
              failureCode: 'transport-timeout',
              providerInvoiceNumber: null,
              issuedAt: null,
            }),
          ),
        },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([]) },
      }),
      ...adminSession,
    });

    const notice = await screen.findByTestId('invoice-unconfirmed');
    expect(notice).toHaveTextContent(/The invoice may exist/);
    expect(screen.getByText(/did not answer in time/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check with the provider' })).toBeInTheDocument();
    expect(screen.getAllByTestId('invoice-unconfirmed')).toHaveLength(1);
    expect(container.querySelector('.invoice-connection-lock')).toBeNull();
    expect(screen.queryByText('Still assigned to')).toBeNull();
  });
});

describe('SalesDocumentPanel - provider failure details (#3843)', () => {
  const rejected = makeFiscalRecord({
    status: 'failed',
    failureMode: 'rejected',
    failureReason: 'The fiscal printer could not register the sale.',
    providerFailureDetails: {
      errorCode: '83',
      deviceErrorCode: '16',
      documentId: '70a7fd05-3c1e-4b8a-9f2d-61e0c4a7b93e',
      hint: null,
    },
  });

  function renderAs(sessionAdapter: ReturnType<typeof createAuthenticatedSessionAdapter>): void {
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([rejected]) },
      }),
      sessionAdapter,
    });
  }

  it('shows the provider identifiers and a copy action to an admin', async () => {
    renderAs(createAuthenticatedSessionAdapter());

    expect(await screen.findByTestId('fiscal-failure-details')).toBeInTheDocument();
    expect(screen.getByText('83')).toBeInTheDocument();
    expect(screen.getByText('16')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy details' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    // #3960 - says what the button does before it is pressed.
    expect(screen.getByTestId('fiscal-register-again-hint')).toHaveTextContent(/as attempt 2\./);
  });

  it('announces the new attempt rather than "Registered." after asking again (#3960)', async () => {
    const register = vi.fn().mockResolvedValue({
      orderId: ORDER_ID,
      connectionId: FISCAL_CONN_ID,
      idempotencyKey: `fiscal:${FISCAL_CONN_ID}:${ORDER_ID}:r1`,
      jobId: 'job_2',
      outcome: 'new-attempt',
      attempt: 1,
      previousAttemptId: rejected.id,
      redrivenFromDead: false,
    });
    const user = userEvent.setup();
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([rejected]), register },
      }),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Attempt 2 requested.'));
    expect(screen.getByRole('status')).not.toHaveTextContent('Registered.');
  });

  it('keeps a refused attempt on record under the attempt that followed it (#3960)', async () => {
    const registered = makeFiscalRecord({
      id: 'fr_2',
      attempt: 1,
      previousAttemptId: rejected.id,
      idempotencyKey: `fiscal:${FISCAL_CONN_ID}:${ORDER_ID}:r1`,
    });
    renderWithProviders(<SalesDocumentPanel technicalSlot={null} order={order} />, {
      apiClient: createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([fiscalConnection]) },
        fiscalization: { listForOrder: vi.fn().mockResolvedValue([registered, rejected]) },
      }),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const earlier = await screen.findByTestId('fiscal-earlier-attempts');
    expect(earlier).toHaveTextContent('Earlier attempts');
    expect(earlier).toHaveTextContent('Attempt 1');
    expect(earlier).toHaveTextContent('Refused');
  });

  it('gives a viewer the short sentence with no identifiers and no register action', async () => {
    renderAs(
      createAuthenticatedSessionAdapter({
        id: 'user_viewer',
        username: 'viewer',
        email: 'viewer@example.com',
        role: 'viewer',
        permissions: ['orders:read', 'invoices:read'],
        analyticsConsent: true,
      }),
    );

    expect(await screen.findByText(/Operators can see the details/)).toBeInTheDocument();
    expect(screen.queryByTestId('fiscal-failure-details')).toBeNull();
    expect(screen.queryByText('83')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
