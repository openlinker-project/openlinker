/**
 * InvoicesListPage - component tests (#758, #1240 A1+C2+C3)
 *
 * Mirrors the webhook deliveries page test: loading / error / empty / data
 * states + "filter drives query" assertions via a mocked api client.
 *
 * New #1240 assertions:
 *   - rowHref is `/invoices/:id` (was `/orders/:orderId`)
 *   - taxId filter drives the query
 *   - BulkActionBar appears on row selection
 *
 * New #2090 assertions: the merged `Document type` column (numbered, receipt,
 * not-yet-issued and copy-instead-of-link branches, plus the `hideBelow`
 * absence #2094 depends on), the two shared identity cells, mobile-card parity
 * with the desktop columns, and one connections request per page.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { renderWithProviders, createMockApiClient } from '../../test/test-utils';
import { mockMobileViewport } from '../../test/viewport';
import { InvoicesListPage } from './invoices-list-page';
import { findViewItem, pickView } from '../../test/views-menu';
import type { InvoicingApi } from '../../features/invoicing/api/invoicing.api';
import type { InvoiceRecord, PaginatedInvoices } from '../../features/invoicing/api/invoicing.types';
import type { Connection } from '../../features/connections/api/connections.types';

function makeConnection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: 'conn_1',
    name: 'PrestaShop Main',
    platformType: 'prestashop',
    status: 'active',
    config: {},
    credentialsBacked: true,
    enabledCapabilities: [],
    supportedCapabilities: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeInvoice(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  return {
    id: 'inv_1',
    connectionId: 'conn_1',
    orderId: 'order_1',
    providerType: 'subiekt-gt',
    documentType: 'invoice',
    status: 'issued',
    providerInvoiceId: 'pi_1',
    providerInvoiceNumber: 'FV/2026/001',
    regulatoryStatus: 'accepted',
    clearanceReference: null,
    pdfUrl: 'https://example.com/invoice.pdf',
    failureMode: null,
    failureCode: null,
    failureReason: null,
    issuedAt: '2026-06-01T10:00:00.000Z',
    createdAt: '2026-06-01T10:00:00.000Z',
    updatedAt: '2026-06-01T10:00:00.000Z',
    orderSummary: null,
    ...overrides,
  };
}

function makeEnvelope(overrides: Partial<PaginatedInvoices> = {}): PaginatedInvoices {
  return { items: [], total: 0, limit: 20, offset: 0, ...overrides };
}

/** Mock api client with the two namespaces the page touches. */
function mockApi(
  list: InvoicingApi['list'],
  connections: Connection[] = [makeConnection()],
  bulkIssue?: InvoicingApi['bulkIssue'],
): ReturnType<typeof createMockApiClient> {
  return createMockApiClient({
    invoicing: { list, ...(bulkIssue ? { bulkIssue } : {}) },
    connections: { list: vi.fn().mockResolvedValue(connections) },
  });
}

/** Every invoice filter lives in the Filters panel (#4565); `section` expands a collapsed one. */
async function openFilters(user: ReturnType<typeof userEvent.setup>, section?: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: /^Filters/ }));
  if (section) await user.click(within(await screen.findByRole('dialog')).getByText(section));
}

describe('InvoicesListPage', () => {
  afterEach(() => {
    cleanup();
    // Two tests stub `navigator` for the clipboard; inline cleanup would leak the
    // stub into every later test in the file if the assertion threw first.
    vi.unstubAllGlobals();
  });

  it('renders the loading skeleton while the list query is pending', () => {
    const list = vi.fn().mockReturnValue(new Promise<PaginatedInvoices>(() => undefined));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('renders the error state with a Retry action when the list query fails', async () => {
    const list = vi.fn().mockRejectedValue(new Error('Network error'));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    expect(await screen.findByText('Unable to load invoices')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('renders the empty state when the list returns zero items', async () => {
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [], total: 0 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    expect(await screen.findByText('No invoices found')).toBeInTheDocument();
  });

  it('renders rows with order id, invoice number, status + regulatory badges, issued date', async () => {
    const invoice = makeInvoice();
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [invoice], total: 1 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    expect(await screen.findByText('order_1')).toBeInTheDocument();
    // Invoice number is an anchor to the (safe https) pdfUrl.
    const link = await screen.findByRole('link', { name: /open invoice pdf/i });
    expect(link).toHaveAttribute('href', 'https://example.com/invoice.pdf');
    expect(within(link).getByText('FV/2026/001')).toBeInTheDocument();
    // Status badge (issued) renders in both the desktop table cell and the
    // mobile card-view meta. The regulatory label is regulator-neutral
    // (#3181 - this list mixes rows from every provider, e.g. this fixture's
    // own `providerType: 'subiekt-gt'`, so it must never assume KSeF): "Accepted"
    // appears both as the row badge AND as a filter <option> (the filter
    // reuses the badge label map, #1585 F7), so assert the non-option badge
    // element specifically.
    expect(screen.getAllByText('Issued').length).toBeGreaterThan(0);
    const accepted = screen.getAllByText('Accepted');
    expect(accepted.some((el) => el.tagName !== 'OPTION')).toBe(true);
  });

  // ---------------------------------------------------------------------
  // #3188 - the Buyer tax ID column. The list already FILTERED on tax
  // identity (`taxId=with|without`, #1202) while showing no column for it, so
  // the filter answered a yes/no question and hid the answer.
  //
  // The three renderings come from the order detail's own component, so there
  // is no second copy of the vocabulary to drift; these assert the states are
  // reachable from this page and carry the hook
  // `docs/plans/mockups/sales-document-tax-number-on-receipt.html` declares.
  // ---------------------------------------------------------------------
  it('renders the buyer tax id verbatim when the document carries one (#3188)', async () => {
    const invoice = makeInvoice({ buyerTaxId: '5213796333' });
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [invoice], total: 1 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    const cell = await screen.findByTestId('invoice-row-tax-id-0');
    expect(within(cell).getByText('5213796333')).toBeInTheDocument();
  });

  // "Has none" and "we were not told" decide DIFFERENT fiscal documents, so the
  // two absences are told apart by hook rather than by wording.
  it('distinguishes asserted-none from not-asserted by hook, not by text (#3188)', async () => {
    const assertedNone = makeInvoice({ id: 'inv_1', buyerTaxId: null });
    const notAsserted = makeInvoice({ id: 'inv_2' });
    const list = vi
      .fn()
      .mockResolvedValue(makeEnvelope({ items: [assertedNone, notAsserted], total: 2 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    const first = await screen.findByTestId('invoice-row-tax-id-0');
    const second = await screen.findByTestId('invoice-row-tax-id-1');
    expect(within(first).getByTestId('order-buyer-tax-id-none')).toBeInTheDocument();
    expect(within(second).getByTestId('order-buyer-tax-id-unknown')).toBeInTheDocument();
  });

  // An invoice issued before the column existed has nothing to backfill from,
  // so it must read as "not asserted" rather than as an empty identifier.
  it('renders a pre-column invoice as not-asserted rather than blank (#3188)', async () => {
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [makeInvoice()], total: 1 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    const cell = await screen.findByTestId('invoice-row-tax-id-0');
    expect(within(cell).getByTestId('order-buyer-tax-id-unknown')).toBeInTheDocument();
  });

  it('links each row to /invoices/:id (not /orders/:orderId)', async () => {
    const user = userEvent.setup();
    const invoice = makeInvoice();
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [invoice], total: 1 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    await screen.findByText('order_1');
    // Row href must point to the invoice detail page.
    const rowLink = screen
      .getAllByRole('link')
      .find((a) => a.getAttribute('href') === '/invoices/inv_1');
    expect(rowLink).toBeDefined();

    // Status filter still drives the query.
    await openFilters(user);
    await user.click(within(screen.getByRole('radiogroup', { name: 'Status' })).getByRole('radio', { name: 'Failed' }));

    await waitFor(() => {
      expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ status: 'failed' });
    });
  });

  it('merges the document number and type into one column, keeping the PDF link (#2090)', async () => {
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [makeInvoice()], total: 1 }));
    const { container } = renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list),
      route: '/invoices',
    });

    // The accessible name carries the number, so 20 rows are 20 distinct links.
    await screen.findByRole('link', { name: 'Open invoice PDF for FV/2026/001 (opens in new tab)' });
    const cell = container.querySelector('.invoice-document-cell');
    expect(cell).not.toBeNull();
    // Number on line 1 (still the PDF anchor), LABELLED type on line 2 - the raw
    // slug `invoice` is what the sibling detail page never showed.
    expect(within(cell as HTMLElement).getByText('FV/2026/001')).toBeInTheDocument();
    expect(within(cell as HTMLElement).getByText('Invoice (faktura)')).toBeInTheDocument();
    expect(within(cell as HTMLElement).queryByText('invoice')).toBeNull();

    // The separate "Invoice no." column is gone. The width is 9 since #3188 added
    // Buyer tax ID (8 before it); the assertion that carries the #2090 intent is
    // the `Invoice no.` absence below, and the count is kept beside it so a
    // column added by accident still fails something.
    const headers = container.querySelectorAll('thead th');
    expect(headers).toHaveLength(9);
    expect(screen.queryByText('Invoice no.')).toBeNull();

    // The merged column must survive 768px - it hosts #2094's tablet fold, so it
    // cannot be the thing that disappears there. Connection keeps its 1024 gate.
    expect(headers[2]?.className).not.toContain('data-table__cell--hide-below-768');
    expect(headers[6]?.className).toContain('data-table__cell--hide-below-1024');
  });

  it('labels every document type the providers can issue, not just invoice and receipt', async () => {
    // Subiekt issues credit-note, KSeF and inFakt issue corrected, inFakt also
    // proforma. Before #2090 all four read as the raw slug on three surfaces.
    const list = vi.fn().mockResolvedValue(
      makeEnvelope({
        items: [
          makeInvoice({ id: 'inv_c', documentType: 'corrected', providerInvoiceNumber: 'KOR/1' }),
          makeInvoice({ id: 'inv_n', documentType: 'credit-note', providerInvoiceNumber: 'NK/1' }),
        ],
        total: 2,
      }),
    );
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    expect(await screen.findByText('Correction (korekta)')).toBeInTheDocument();
    expect(screen.getByText('Credit note (nota kredytowa)')).toBeInTheDocument();
    expect(screen.queryByText('corrected')).toBeNull();
    expect(screen.queryByText('credit-note')).toBeNull();
  });

  it('says "Not yet issued" rather than rendering a blank cell for a failed record', async () => {
    // `InvoiceService` writes `documentType: ''` on the pending row and the
    // failure patch never backfills it, and both production issuance paths omit
    // the type - so a raw render left the merged cell's ONLY text empty on every
    // row a triage filter selects.
    const list = vi.fn().mockResolvedValue(
      makeEnvelope({
        items: [
          makeInvoice({ status: 'failed', documentType: '', providerInvoiceNumber: null }),
        ],
        total: 1,
      }),
    );
    const { container } = renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list),
      route: '/invoices',
    });

    const cell = (await screen.findByText('Not yet issued')).closest('.invoice-document-cell');
    expect(cell).not.toBeNull();
    // The dash is an `EmptyValue`, so a screen reader hears a word.
    expect(within(cell as HTMLElement).getByLabelText('No value')).toBeInTheDocument();
    expect(container.querySelector('.invoice-document-cell')?.textContent).not.toBe('-');
  });

  it('makes the document number copyable when the provider ships no PDF url', async () => {
    // KSeF and inFakt both hard-null `pdfUrl`, so line 1 was inert text - the one
    // identifier on the row with no affordance at all, on a page organised around
    // reconciling by document number.
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const list = vi.fn().mockResolvedValue(
      makeEnvelope({
        items: [makeInvoice({ pdfUrl: null, providerInvoiceNumber: 'FV/2026/08/0042' })],
        total: 1,
      }),
    );
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    fireEvent.click(
      await screen.findByRole('button', { name: 'Copy document number FV/2026/08/0042' }),
    );
    expect(writeText).toHaveBeenCalledWith('FV/2026/08/0042');
    expect(screen.queryByRole('link', { name: /open invoice pdf/i })).toBeNull();
  });

  it('renders the mobile card from the same two renderers as the desktop columns', async () => {
    // The card used to headline `providerInvoiceNumber ?? r.orderId`, i.e. the raw
    // 41-character UUID this issue exists to remove, on every not-yet-issued row.
    const viewport = mockMobileViewport();
    try {
      const list = vi.fn().mockResolvedValue(
        makeEnvelope({
          items: [
            makeInvoice({
              orderId: 'ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9',
              providerInvoiceNumber: null,
              documentType: '',
              orderSummary: {
                orderNumber: '6839-2911-4402',
                firstItemName: 'Terra Wool Coat',
                firstItemImageUrl: null,
                itemCount: 1,
              },
            }),
          ],
          total: 1,
        }),
      );
      const rendered = renderWithProviders(<InvoicesListPage />, {
        apiClient: mockApi(list),
        route: '/invoices',
      });

      const { container } = rendered;
      expect(await screen.findByText('Not yet issued')).toBeInTheDocument();
      expect(screen.queryByRole('table')).toBeNull();
      // Same facts as the desktop columns, never a raw id.
      expect(screen.getByText(/6839-2911-4402/)).toBeInTheDocument();
      expect(
        screen.queryByText('ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9'),
      ).toBeNull();

      // `DataTableCard` wraps title + subtitle in the row's `<Link>`, so the card
      // renderers must be text-only: an `<a>` or `<button>` in there is invalid
      // AND its click bubbles to the card link, so the control navigates instead
      // of doing its job.
      const cardMain = container.querySelector('.data-table__card-main');
      expect(cardMain).not.toBeNull();
      expect((cardMain as HTMLElement).querySelector('a, button')).toBeNull();
    } finally {
      viewport.restore();
    }
  });

  it('keeps the document number copyable when the provider pdf url is not http(s)', async () => {
    // `InvoicePdfLink` renders an anchor only for a safe http(s) URL and nothing
    // validates the scheme server-side, so branching on `pdfUrl` truthiness left a
    // relative or garbage URL rendering inert plain text - the exact state the
    // Copy fallback exists to remove.
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const list = vi.fn().mockResolvedValue(
      makeEnvelope({
        items: [
          makeInvoice({ pdfUrl: 'javascript:alert(1)', providerInvoiceNumber: 'FV/2026/08/0042' }),
        ],
        total: 1,
      }),
    );
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    expect(
      await screen.findByRole('button', { name: 'Copy document number FV/2026/08/0042' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /open invoice pdf/i })).toBeNull();
  });

  it('shortens a long order number on the mobile card, matching the desktop cell', async () => {
    const viewport = mockMobileViewport();
    try {
      const list = vi.fn().mockResolvedValue(
        makeEnvelope({
          items: [
            makeInvoice({
              orderSummary: {
                orderNumber: 'd1f4a2c3-9b8e-4f7a-a1b2-c3d4e5f60789',
                firstItemName: null,
                firstItemImageUrl: null,
                itemCount: 1,
              },
            }),
          ],
          total: 1,
        }),
      );
      renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

      // `formatOrderRef`'s head-tail form, the same shortening the desktop cell
      // applies - the card reimplementing identity resolution is how it drifted.
      expect(await screen.findByText('d1f4a2c3…f60789')).toBeInTheDocument();
      expect(screen.queryByText('d1f4a2c3-9b8e-4f7a-a1b2-c3d4e5f60789')).toBeNull();
    } finally {
      viewport.restore();
    }
  });

  it('shows the connection loading state rather than Unknown on a cold load', async () => {
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [makeInvoice()], total: 1 }));
    const { container } = renderWithProviders(<InvoicesListPage />, {
      apiClient: createMockApiClient({
        invoicing: { list },
        connections: { list: vi.fn().mockReturnValue(new Promise(() => {})) },
      }),
      route: '/invoices',
    });

    await screen.findByText('Invoice (faktura)');
    expect(container.querySelector('.connection-cell [aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText('Unknown')).toBeNull();
  });

  it('renders the em dash over the document type for a receipt with no provider number', async () => {
    // Expected shape, not an error state: the type on line 2 still identifies it.
    const list = vi.fn().mockResolvedValue(
      makeEnvelope({
        items: [makeInvoice({ documentType: 'receipt', providerInvoiceNumber: null })],
        total: 1,
      }),
    );
    const { container } = renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list),
      route: '/invoices',
    });

    await screen.findAllByText('Receipt');
    const cell = container.querySelector('.invoice-document-cell') as HTMLElement;
    expect(within(cell).getByLabelText('No value')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /open invoice pdf/i })).toBeNull();
  });

  it('renders the Order column from the orderSummary projection, linking to the order (#2090)', async () => {
    const list = vi.fn().mockResolvedValue(
      makeEnvelope({
        items: [
          makeInvoice({
            orderId: 'ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9',
            orderSummary: {
              orderNumber: '6839-2911-4402',
              firstItemName: 'Terra Wool Coat',
              firstItemImageUrl: null,
              itemCount: 3,
            },
          }),
        ],
        total: 1,
      }),
    );
    const { container } = renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list),
      route: '/invoices',
    });

    // Was the raw 41-character orderId in a mono span - no link, no Copy.
    expect(await screen.findByRole('link', { name: '6839-2911-4402' })).toHaveAttribute(
      'href',
      '/orders/ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9',
    );
    expect(screen.getByText('Terra Wool Coat')).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
    expect(
      screen.queryByText('ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9'),
    ).toBeNull();

    // The row still navigates to the INVOICE; the in-cell order link is nested in
    // no anchor, since `DataTable` linkifies the first cell only.
    expect(
      screen.getAllByRole('link').some((a) => a.getAttribute('href') === '/invoices/inv_1'),
    ).toBe(true);
    expect(container.querySelector('a a')).toBeNull();
  });

  it('copies the full internal order id from the Order cell (#2090)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const list = vi.fn().mockResolvedValue(
      makeEnvelope({
        items: [
          makeInvoice({
            orderId: 'ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9',
            orderSummary: {
              orderNumber: '6839-2911-4402',
              firstItemName: null,
              firstItemImageUrl: null,
              itemCount: 1,
            },
          }),
        ],
        total: 1,
      }),
    );
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    const copy = await screen.findByRole('button', {
      name: 'Copy internal order ID for order 6839-2911-4402',
    });
    fireEvent.click(copy);

    expect(writeText).toHaveBeenCalledWith('ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9');
  });

  it('links the shortened internal order id when no order summary resolves', async () => {
    // #2090's AC asked for `–`; the shared cell deliberately renders a link
    // instead, because `buildOrderSummary` also returns null for "the snapshot
    // carried no parseable items" - a live order. What the issue actually removes
    // is the raw 41-character UUID, and a shortened link removes it.
    const list = vi.fn().mockResolvedValue(
      makeEnvelope({
        items: [
          makeInvoice({
            orderId: 'ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9',
            orderSummary: null,
          }),
        ],
        total: 1,
      }),
    );
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    expect(await screen.findByRole('link', { name: 'ol_order_a4f3…c9' })).toHaveAttribute(
      'href',
      '/orders/ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9',
    );
    // The raw untruncated id - what this issue removes - is nowhere on the row.
    expect(
      screen.queryByText('ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9'),
    ).toBeNull();
  });

  it('renders the connection as the shared cell, not an id hidden in a title attribute (#2090)', async () => {
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [makeInvoice()], total: 1 }));
    const { container } = renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list),
      route: '/invoices',
    });

    await screen.findByText('order_1');
    const cell = container.querySelector('.connection-cell') as HTMLElement;
    expect(cell).not.toBeNull();
    expect(within(cell).getByRole('link', { name: 'PrestaShop Main' })).toHaveAttribute(
      'href',
      '/connections/conn_1',
    );
    // The id is now readable and copyable text, not a `title` on a muted span.
    expect(within(cell).getByText('conn_1')).toBeInTheDocument();
    expect(
      within(cell).getByRole('button', { name: 'Copy connection ID for PrestaShop Main' }),
    ).toBeInTheDocument();
    // No adornment on this page - an invoice's connection IS its issuing provider.
    expect(cell.querySelector('.connection-cell__adornment')).toBeNull();
  });

  it('folds the connection into the Document type cell so 768px does not lose it (#2094)', async () => {
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [makeInvoice()], total: 1 }));
    const { container } = renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list),
      route: '/invoices',
    });

    await screen.findByText('Invoice (faktura)');

    // What a document is and who issued it are the same sentence - and this
    // column is deliberately always visible, which is what makes it a valid host.
    const fold = container.querySelector('.invoice-document-cell .conn-fold');
    expect(fold).not.toBeNull();

    const foldEl = fold as HTMLElement;
    expect(within(foldEl).getByRole('link', { name: 'PrestaShop Main' })).toBeInTheDocument();
    // No adornment on this page, matching the desktop cell: an invoice's
    // connection IS its issuing provider and the header already says so.
    expect(foldEl.querySelector('.conn-fold__adornment')).toBeNull();
    // And no copyable id in the relocated form.
    expect(foldEl.querySelector('.copyable-id')).toBeNull();
    expect(within(foldEl).queryByRole('button')).toBeNull();

    // The desktop column keeps its 1024 gate - not lowered to 768.
    const headers = container.querySelectorAll('thead th');
    expect(headers[6]?.className).toContain('data-table__cell--hide-below-1024');

    // The merged Document type column must stay visible at 768, since it is the
    // host - this is the constraint #2090 recorded for exactly this reason.
    expect(headers[2]?.className).not.toContain('data-table__cell--hide-below-768');
  });

  it('issues one connections request for the whole page, never one per row', async () => {
    const connectionsList = vi.fn().mockResolvedValue([makeConnection()]);
    const getById = vi.fn();
    const list = vi.fn().mockResolvedValue(
      makeEnvelope({
        items: [
          makeInvoice({ id: 'inv_1', connectionId: 'conn_1' }),
          makeInvoice({ id: 'inv_2', connectionId: 'conn_1' }),
          makeInvoice({ id: 'inv_3', connectionId: 'conn_missing' }),
        ],
        total: 3,
      }),
    );
    renderWithProviders(<InvoicesListPage />, {
      apiClient: createMockApiClient({
        invoicing: { list },
        connections: { list: connectionsList, getById },
      }),
      route: '/invoices',
    });

    // Two rows share conn_1, so this is intentionally findAll.
    await screen.findAllByText('PrestaShop Main');
    expect(connectionsList).toHaveBeenCalledTimes(1);
    expect(getById).not.toHaveBeenCalled();
  });

  it('drives the query with the regulatoryStatus filter', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [], total: 0 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    await screen.findByText('No invoices found');
    await openFilters(user, 'Regulatory status');
    await user.click(within(screen.getByRole('radiogroup', { name: 'Regulatory status' })).getByRole('radio', { name: 'Rejected' }));

    await waitFor(() => {
      expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ regulatoryStatus: 'rejected' });
    });
  });

  it('drives the query with the connection filter', async () => {
    const user = userEvent.setup();
    const connection = makeConnection();
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [], total: 0 }));
    renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list, [connection]),
      route: '/invoices',
    });

    await screen.findByText('No invoices found');
    await openFilters(user, 'Connection');
    await user.click(await screen.findByRole('radio', { name: 'PrestaShop Main' }));

    await waitFor(() => {
      expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ connectionId: connection.id });
    });
  });

  it('drives the query with the taxId filter (with/without)', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [], total: 0 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    await screen.findByText('No invoices found');
    await openFilters(user, 'Buyer tax ID');
    await user.click(screen.getByRole('radio', { name: 'With tax ID' }));

    await waitFor(() => {
      expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ taxId: 'with' });
    });
  });

  it('widens the issued date range to UTC bounds (issuedFrom T00:00:00.000Z / issuedTo T23:59:59.999Z) in the query', async () => {
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [], total: 0 }));
    renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list),
      route: '/invoices?issuedFrom=2026-06-01&issuedTo=2026-06-30',
    });

    await waitFor(() => {
      expect(list.mock.calls.at(-1)?.[0]).toMatchObject({
        issuedFrom: '2026-06-01T00:00:00.000Z',
        issuedTo: '2026-06-30T23:59:59.999Z',
      });
    });
  });

  it('paginates with limit=20 and offset, disabling Previous/Next at the bounds', async () => {
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [makeInvoice()], total: 1 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    await screen.findByText('order_1');
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(list.mock.calls.at(-1)?.[1]).toMatchObject({ limit: 20, offset: 0 });
  });

  it('enables Next and advances the offset by the page size when more pages exist', async () => {
    const user = userEvent.setup();
    const list = vi
      .fn()
      .mockResolvedValue(makeEnvelope({ items: [makeInvoice()], total: 45, limit: 20, offset: 0 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    await screen.findByText('order_1');
    const next = screen.getByRole('button', { name: 'Next' });
    expect(next).toBeEnabled();
    await user.click(next);

    await waitFor(() => {
      expect(list.mock.calls.at(-1)?.[1]).toMatchObject({ limit: 20, offset: 20 });
    });
  });

  it('renders providerInvoiceNumber as plain text (not an anchor) when pdfUrl is a non-http(s) scheme', async () => {
    const invoice = makeInvoice({ pdfUrl: 'javascript:alert(1)' });
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [invoice], total: 1 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    expect(await screen.findByText('FV/2026/001')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /open invoice pdf/i })).not.toBeInTheDocument();
  });

  it('renders the "N/A" regulatory badge for a not-applicable row (not a blank cell)', async () => {
    const invoice = makeInvoice({ regulatoryStatus: 'not-applicable' });
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [invoice], total: 1 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    expect(await screen.findByText('N/A')).toBeInTheDocument();
  });

  it('falls back to "All" for an out-of-enum status/regulatoryStatus URL param (calls list with undefined, not the raw value)', async () => {
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [], total: 0 }));
    renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list),
      route: '/invoices?status=bogus&regulatoryStatus=nope',
    });

    await waitFor(() => expect(list).toHaveBeenCalled());
    const filters = list.mock.calls.at(-1)?.[0];
    expect(filters?.status).toBeUndefined();
    expect(filters?.regulatoryStatus).toBeUndefined();
  });

  it('BulkActionBar appears after checking a row and hides when selection cleared', async () => {
    const user = userEvent.setup();
    const invoice = makeInvoice();
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [invoice], total: 1 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    await screen.findByText('order_1');

    const checkbox = screen.getByRole('checkbox', { name: /select invoice/i });
    await user.click(checkbox);

    // BulkActionBar renders when count > 0
    expect(screen.getByRole('button', { name: /retry selected/i })).toBeInTheDocument();

    // Clear selection: count returns to 0, bar is aria-hidden
    await user.click(screen.getByRole('button', { name: /clear selection/i }));
    await waitFor(() => {
      // BulkActionBar sets aria-hidden when count=0; the button is still in
      // DOM but the container is hidden (aria-hidden). Use the aria-hidden
      // attribute on the wrapper to assert the bar is collapsed.
      const bar = document.querySelector('.bulk-action-bar');
      expect(bar?.getAttribute('aria-hidden')).toBe('true');
    });
  });

  it('fans out one bulkIssue call per connectionId when selected rows span connections (#1355)', async () => {
    const user = userEvent.setup();
    const connA = makeConnection({ id: 'conn_a', name: 'Connection A' });
    const connB = makeConnection({ id: 'conn_b', name: 'Connection B' });
    const invoiceA = makeInvoice({ id: 'inv_a', orderId: 'order_a', connectionId: 'conn_a' });
    const invoiceB = makeInvoice({ id: 'inv_b', orderId: 'order_b', connectionId: 'conn_b' });
    const list = vi
      .fn()
      .mockResolvedValue(makeEnvelope({ items: [invoiceA, invoiceB], total: 2 }));
    const bulkIssue = vi
      .fn()
      .mockResolvedValueOnce({ issued: 1, skipped: 0, failed: 0, results: [] })
      .mockResolvedValueOnce({ issued: 0, skipped: 1, failed: 0, results: [] });

    renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list, [connA, connB], bulkIssue),
      route: '/invoices',
    });

    await screen.findByText('order_a');
    const checkboxes = screen.getAllByRole('checkbox', { name: /select invoice/i });
    await user.click(checkboxes[0]);
    await user.click(checkboxes[1]);

    await user.click(screen.getByRole('button', { name: /issue invoices/i }));
    await user.click(screen.getByRole('button', { name: 'Issue' }));

    await waitFor(() => {
      expect(bulkIssue).toHaveBeenCalledTimes(2);
    });
    expect(bulkIssue).toHaveBeenCalledWith({ connectionId: 'conn_a', orderIds: ['order_a'] });
    expect(bulkIssue).toHaveBeenCalledWith({ connectionId: 'conn_b', orderIds: ['order_b'] });

    // Banner sums issued/skipped/failed across both connection groups. Query by
    // the banner's own text (robust to the Alert component's internal markup /
    // CSS class names) rather than the `alert__description` implementation class.
    const banner = await screen.findByText(/Bulk issue complete\./);
    expect(banner.textContent).toContain('Issued 1 of 2.');
    expect(banner.textContent).toContain('1 skipped (already issued or in progress).');
  });

  it('reports issued against the asked total and flags orders the server did not account for (DEF-21)', async () => {
    const user = userEvent.setup();
    const conn = makeConnection({ id: 'conn_a', name: 'Connection A' });
    const invoiceA = makeInvoice({ id: 'inv_a', orderId: 'order_a', connectionId: 'conn_a' });
    const invoiceB = makeInvoice({ id: 'inv_b', orderId: 'order_b', connectionId: 'conn_a' });
    const list = vi
      .fn()
      .mockResolvedValue(makeEnvelope({ items: [invoiceA, invoiceB], total: 2 }));
    const bulkIssue = vi
      .fn()
      .mockResolvedValueOnce({ issued: 1, skipped: 0, failed: 0, total: 2, results: [] });

    renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list, [conn], bulkIssue),
      route: '/invoices',
    });

    await screen.findByText('order_a');
    const checkboxes = screen.getAllByRole('checkbox', { name: /select invoice/i });
    await user.click(checkboxes[0]);
    await user.click(checkboxes[1]);
    await user.click(screen.getByRole('button', { name: /issue invoices/i }));
    await user.click(screen.getByRole('button', { name: 'Issue' }));

    const banner = await screen.findByText(/Bulk issue complete\./);
    expect(banner.textContent).toContain('Issued 1 of 2.');
    expect(banner.textContent).toContain('Some orders were not reported back');
  });

  it('renders the clearanceReference (KSeF number) column when present', async () => {
    const invoice = makeInvoice({ clearanceReference: '5260001246-20260625-A1B2-3D' });
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [invoice], total: 1 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    expect(await screen.findByText('5260001246-20260625-A1B2-3D')).toBeInTheDocument();
  });

  // ---------------------------------------------------------------------
  // #3194 - the regulatory-status filter reverses a prior deliberate
  // exclusion of `not-applicable` (a real, reachable outcome). `cleared`
  // stays excluded: nothing in the tree writes it, so selecting it would
  // filter to a state nothing can be in. A chip surfaces the count +
  // elapsed age of invoices currently `pending-submission` (never an ETA -
  // OpenLinker has no basis for one).
  // ---------------------------------------------------------------------
  it('makes not-applicable selectable but keeps cleared excluded (#3194)', async () => {
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [], total: 0 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    await screen.findByText('No invoices found');
    await openFilters(userEvent.setup(), 'Regulatory status');
    const group = screen.getByRole('radiogroup', { name: 'Regulatory status' });
    // Fallback label (#1585 F7): "N/A" for not-applicable.
    expect(within(group).getByRole('radio', { name: 'N/A' })).toBeInTheDocument();
    expect(within(group).queryByRole('radio', { name: 'Clearing' })).toBeNull();
    expect(within(group).getAllByRole('radio')).toHaveLength(6); // "All" + 5 values
  });

  it('renders the awaiting-submission chip with a count and an elapsed-age phrase, never an ETA (#3194)', async () => {
    // Real clock, deliberately: `screen.findBy*` polls via real timers, and
    // fake timers left engaged past this test (e.g. by an early assertion
    // failure) would hang every later test in the file. A wall-clock offset
    // from `Date.now()` is exact enough at day/hour granularity.
    //
    // Ages off `issuedAt` (never `updatedAt`, which the offline-resubmit
    // sweep bumps on every claim - see the page's own docblock), so this
    // sets `issuedAt` and deliberately leaves `updatedAt` at a DIFFERENT,
    // unrelated timestamp: were the code still keyed on `updatedAt`, this
    // test would fail rather than pass on stale reasoning.
    const fourteenHoursAgo = new Date(Date.now() - 14 * 3_600_000).toISOString();
    const awaiting = makeInvoice({
      id: 'inv_awaiting',
      regulatoryStatus: 'pending-submission',
      issuedAt: fourteenHoursAgo,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [awaiting], total: 1 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    await openFilters(userEvent.setup());
    const chip = await screen.findByTestId('invoices-chip-awaiting');
    expect(chip.textContent).toContain('Awaiting submission');
    expect(chip.textContent).toContain('1');
    expect(chip.textContent).toContain('oldest 14 h');
    // Not a completion-time estimate under any spelling.
    expect(chip.textContent?.toLowerCase()).not.toMatch(/eta|estimate|expected/);
  });

  it('does not render the awaiting-submission chip when no invoice is pending-submission (#3194)', async () => {
    const list = vi.fn().mockResolvedValue(
      makeEnvelope({ items: [makeInvoice({ regulatoryStatus: 'accepted' })], total: 1 }),
    );
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    await screen.findByText('order_1');
    await openFilters(userEvent.setup());
    expect(screen.queryByTestId('invoices-chip-awaiting')).toBeNull();
  });

  it('clicking the awaiting-submission chip drives the regulatoryStatus filter', async () => {
    const user = userEvent.setup();
    const awaiting = makeInvoice({ id: 'inv_awaiting', regulatoryStatus: 'pending-submission' });
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [awaiting], total: 1 }));
    renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

    await openFilters(userEvent.setup());
    const chip = await screen.findByTestId('invoices-chip-awaiting');
    await user.click(chip);

    await waitFor(() => {
      expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ regulatoryStatus: 'pending-submission' });
    });
    expect(chip).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the chip visible and clickable-to-clear while the filter is active, even at a zero count', async () => {
    // Once applied, the fetched page may legitimately hold no matching rows -
    // the chip must remain so the filter stays clearable (the
    // `salesDocumentBlocked` chip's rule on the orders list, #2100 review).
    const list = vi.fn().mockResolvedValue(makeEnvelope({ items: [], total: 0 }));
    renderWithProviders(<InvoicesListPage />, {
      apiClient: mockApi(list),
      route: '/invoices?regulatoryStatus=pending-submission',
    });

    await openFilters(userEvent.setup());
    const chip = await screen.findByTestId('invoices-chip-awaiting');
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(chip.textContent).toContain('0');
  });

  // -------------------------------------------------------------------
  // #4241 - saved views: built-in views, columns and selection.
  // -------------------------------------------------------------------
  describe('saved views', () => {
    const rows = (): PaginatedInvoices => makeEnvelope({ items: [makeInvoice()], total: 1 });

    it('opens on the All invoices view', async () => {
      const list = vi.fn().mockResolvedValue(rows());
      renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

      expect(await findViewItem(/^All invoices/)).toHaveAttribute(
        'aria-current',
        'true',
      );
      expect(await screen.findByText('order_1')).toBeInTheDocument();
    });

    it('sends the filters of a built-in view and marks it active', async () => {
      const user = userEvent.setup();
      const list = vi.fn().mockResolvedValue(rows());
      renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

      await pickView(/^Rejected by regulator/, user);

      await waitFor(() => {
        expect(list).toHaveBeenLastCalledWith(
          expect.objectContaining({ regulatoryStatus: 'rejected' }),
          { limit: 20, offset: 0 },
        );
      });
      expect(await findViewItem(/^Rejected by regulator/, user)).toHaveAttribute(
        'aria-current',
        'true',
      );
    });

    it('keeps a deep link instead of applying the default view', async () => {
      const list = vi.fn().mockResolvedValue(rows());
      renderWithProviders(<InvoicesListPage />, {
        apiClient: mockApi(list),
        route: '/invoices?status=failed',
      });

      await waitFor(() => {
        expect(list).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }), {
          limit: 20,
          offset: 0,
        });
      });
      expect(await findViewItem(/^Failed/)).toHaveAttribute(
        'aria-current',
        'true',
      );
    });

    it('hides a column that the view drops', async () => {
      const user = userEvent.setup();
      const list = vi.fn().mockResolvedValue(rows());
      renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

      expect(await screen.findByRole('columnheader', { name: 'Clearance ref.' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Columns & sort/ }));
      await user.click(await screen.findByRole('button', { name: /^Hide field Clearance ref\./ }));
      await user.click(screen.getAllByRole('button', { name: 'Done' })[0]);

      await waitFor(() => {
        expect(screen.queryByRole('columnheader', { name: 'Clearance ref.' })).not.toBeInTheDocument();
      });
      expect(await screen.findByRole('columnheader', { name: 'Issued' })).toBeInTheDocument();
    });

    it('clears the row selection when another view is opened', async () => {
      const user = userEvent.setup();
      const list = vi.fn().mockResolvedValue(rows());
      renderWithProviders(<InvoicesListPage />, { apiClient: mockApi(list), route: '/invoices' });

      await user.click((await screen.findAllByRole('checkbox', { name: 'Select invoice' }))[0]);
      expect((await screen.findAllByRole('checkbox', { name: 'Select invoice' }))[0]).toBeChecked();

      await pickView(/^Failed/, user);

      await waitFor(() => {
        expect(screen.getAllByRole('checkbox', { name: 'Select invoice' })[0]).not.toBeChecked();
      });
    });
  });
});
