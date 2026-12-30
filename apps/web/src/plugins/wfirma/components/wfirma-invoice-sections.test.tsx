import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InvoiceRecord } from '../../../features/invoicing';
import {
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { WfirmaInvoiceCorrectionFlow } from './wfirma-invoice-correction-flow';
import { WfirmaInvoiceDetailSection } from './wfirma-invoice-detail-section';

const connection = { ...sampleConnection, platformType: 'wfirma' };

function invoice(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  return {
    id: 'inv-1',
    connectionId: connection.id,
    orderId: 'o1',
    providerType: 'wfirma',
    documentType: 'invoice',
    status: 'issued',
    providerInvoiceId: '77',
    providerInvoiceNumber: '40/12/2026',
    regulatoryStatus: 'accepted',
    clearanceReference: '5252445767-20261229-AB',
    pdfUrl: null,
    failureMode: null,
    failureCode: null,
    failureReason: null,
    issuedAt: '2026-12-29T10:00:00.000Z',
    createdAt: '2026-12-29T10:00:00.000Z',
    updatedAt: '2026-12-29T10:00:00.000Z',
    orderSummary: null,
    ...overrides,
  };
}

afterEach(cleanup);

describe('WfirmaInvoiceDetailSection', () => {
  it('should show the KSeF number and the PDF, and no UPO', async () => {
    renderWithProviders(<WfirmaInvoiceDetailSection invoice={invoice()} connection={connection} />);
    expect(await screen.findByText('5252445767-20261229-AB')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    expect(screen.queryByText(/UPO/)).not.toBeInTheDocument();
  });

  it('should not call a waiting document sent', async () => {
    renderWithProviders(
      <WfirmaInvoiceDetailSection
        invoice={invoice({ regulatoryStatus: 'submitted', clearanceReference: null })}
        connection={connection}
      />,
    );
    expect(await screen.findByText('Waiting for KSeF')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('should say plainly that a document was not sent', async () => {
    renderWithProviders(
      <WfirmaInvoiceDetailSection
        invoice={invoice({ regulatoryStatus: 'not-applicable', clearanceReference: null })}
        connection={connection}
      />,
    );
    expect(await screen.findByText('Not sent to KSeF')).toBeInTheDocument();
    expect(screen.getByText(/has not sent this document to KSeF/)).toBeInTheDocument();
    // The API serves neither file before KSeF accepts the document.
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each(['rejected', 'submitted'] as const)('should pass on what KSeF said when %s', async (regulatoryStatus) => {
    renderWithProviders(
      <WfirmaInvoiceDetailSection
        invoice={invoice({ regulatoryStatus, clearanceReference: null, clearanceDetail: 'Zły NIP' })}
        connection={connection}
      />,
    );
    expect(await screen.findByText('Zły NIP')).toBeInTheDocument();
  });

  it('should render nothing for a document that was not issued', () => {
    renderWithProviders(
      <WfirmaInvoiceDetailSection invoice={invoice({ status: 'failed' })} connection={connection} />,
    );
    expect(screen.queryByTestId('wfirma-ksef')).not.toBeInTheDocument();
  });
});

describe('WfirmaInvoiceCorrectionFlow', () => {
  const line = { name: 'Kubek', quantity: 2, unitNet: 40, taxRate: '23', net: 80, tax: 18.4, gross: 98.4 };
  const content = {
    seller: null,
    buyer: { name: 'K', taxId: null, address: {} },
    lines: [line],
    taxBreakdown: [],
    totals: { net: 80, tax: 18.4, gross: 98.4 },
    currency: 'PLN',
    issueDate: null,
    saleDate: null,
    payment: null,
    linesIndexedByCorrection: true,
  };

  it('should ask for a change before sending, then send the changed line', async () => {
    const issueCorrection = vi.fn().mockResolvedValue(invoice({ id: 'corr-1' }));
    const onCorrectionIssued = vi.fn();
    renderWithProviders(
      <WfirmaInvoiceCorrectionFlow
        invoice={invoice()}
        connection={connection}
        onClose={vi.fn()}
        onCorrectionIssued={onCorrectionIssued}
      />,
      {
        apiClient: createMockApiClient({
          invoicing: { getContent: vi.fn().mockResolvedValue(content), issueCorrection } as never,
        }),
      },
    );
    const submit = await screen.findByRole('button', { name: 'Issue correction' });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent('at least one line');

    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Zwrot' } });
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '1' } });
    fireEvent.click(submit);
    await waitFor(() => expect(onCorrectionIssued).toHaveBeenCalledWith('corr-1'));
    expect(JSON.stringify(issueCorrection.mock.calls[0])).toContain('"newQuantity":1');
  });

  it('should not offer to send when the lines could not be loaded', async () => {
    renderWithProviders(
      <WfirmaInvoiceCorrectionFlow
        invoice={invoice()}
        connection={connection}
        onClose={vi.fn()}
        onCorrectionIssued={vi.fn()}
      />,
      {
        apiClient: createMockApiClient({
          invoicing: {
            getContent: vi.fn().mockResolvedValue({ ...content, linesIndexedByCorrection: false }),
          } as never,
        }),
      },
    );
    expect(await screen.findByText(/could not load the lines/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Issue correction' })).toBeDisabled();
  });
});
