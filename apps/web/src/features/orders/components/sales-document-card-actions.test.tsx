import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import {
  resolveSalesDocumentCardState,
  type SalesDocumentCardInput,
} from '../../sales-documents';
import { SalesDocumentCardActions } from './sales-document-card-actions';

afterEach(cleanup);

function input(over: Partial<SalesDocumentCardInput> = {}): SalesDocumentCardInput {
  return {
    surface: 'order',
    kind: 'invoice',
    status: 'issued',
    documentNumber: 'FV/1',
    ksefNumber: null,
    regulatoryStatus: 'accepted',
    ksefTracked: true,
    printable: true,
    verificationUrl: null,
    receiptHandover: null,
    receiptLink: 'idle',
    blockReason: null,
    unresolvedReason: null,
    providerPlatformType: 'infakt',
    mailed: null,
    warehouseRelease: null,
    gift: false,
    role: 'operator',
    ...over,
  };
}

function mount(
  over: Partial<SalesDocumentCardInput>,
  handlers: Parameters<typeof SalesDocumentCardActions>[0]['handlers'] = {},
  apiClient = createMockApiClient({}),
): ReturnType<typeof renderWithProviders> {
  const state = resolveSalesDocumentCardState(input(over));
  return renderWithProviders(
    <SalesDocumentCardActions
      state={state}
      invoiceId="inv-1"
      platformType={over.providerPlatformType ?? 'infakt'}
      handlers={handlers}
    />,
    { apiClient },
  );
}

describe('SalesDocumentCardActions', () => {
  it('should offer Print and Download PDF for an issued invoice, and a correction in the overflow', async () => {
    mount({}, { issueCorrection: vi.fn() });
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Issue a correction' })).toBeInTheDocument();
  });

  it('should never draw an action whose flow it cannot run', () => {
    mount({ status: 'rejected' }, {});
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Issue by hand' })).toBeNull();
  });

  it('should run a host handler when its action is clicked', () => {
    const retry = vi.fn();
    mount({ status: 'rejected' }, { retry });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('should draw the email action only when the host supplies a handler', () => {
    const email = vi.fn();
    mount({}, { email });
    fireEvent.click(screen.getByRole('button', { name: 'Send by email' }));
    expect(email).toHaveBeenCalledTimes(1);
  });

  it('should draw no email action when the host has none', () => {
    mount({}, {});
    expect(screen.queryByRole('button', { name: /Send by email|Send again/ })).toBeNull();
  });

  it('should fetch the rendered document to print it', async () => {
    const downloadDocument = vi.fn().mockResolvedValue(new Blob(['%PDF']));
    mount({}, {}, createMockApiClient({ invoicing: { downloadDocument } }));
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(downloadDocument).toHaveBeenCalledWith('inv-1', 'rendered'));
  });

  it('should hide the PDF download for a KSeF invoice, whose preview is the plugin section', () => {
    mount({ providerPlatformType: 'ksef' }, {});
    expect(screen.queryByRole('button', { name: 'Download PDF' })).toBeNull();
  });

  it.each(['packer', 'viewer'] as const)('should offer %s nothing at all', (role) => {
    mount({ role }, { issueCorrection: vi.fn() });
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
});
