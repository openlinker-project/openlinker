import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { InvoiceRecord } from '@openlinker/core/invoicing';

import { assessInvoicePrintability, NOT_PRINTABLE } from './assess-invoice-printability';

const record = (over: Partial<InvoiceRecord> = {}): InvoiceRecord =>
  ({ id: 'inv-1', connectionId: 'conn-1', regulatoryStatus: 'accepted', ...over }) as InvoiceRecord;

const integrationsWith = (adapter: unknown): IIntegrationsService =>
  ({ getCapabilityAdapter: jest.fn().mockResolvedValue(adapter) }) as unknown as IIntegrationsService;

describe('assessInvoicePrintability', () => {
  it('should answer not printable without resolving an adapter when the clearance is not accepted', async () => {
    const integrations = integrationsWith({});
    const result = await assessInvoicePrintability(integrations, record({ regulatoryStatus: 'submitted' }));
    expect(result).toEqual(NOT_PRINTABLE);
    expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
  });

  it('should answer printable when the adapter reads regulatory documents and offers the rendered kind', async () => {
    const adapter = {
      getRegulatoryDocument: jest.fn(),
      supportedRegulatoryDocumentKinds: () => ['rendered'],
    };
    await expect(assessInvoicePrintability(integrationsWith(adapter), record())).resolves.toEqual({
      printable: true,
      verificationUrl: null,
    });
  });

  it('should not report printable for a provider that only has a confirmation document', async () => {
    const adapter = {
      getRegulatoryDocument: jest.fn(),
      supportedRegulatoryDocumentKinds: () => ['source'],
    };
    await expect(assessInvoicePrintability(integrationsWith(adapter), record())).resolves.toEqual(NOT_PRINTABLE);
  });

  it('should answer link-only when the adapter cannot render but the authority gives a public link', async () => {
    const adapter = { getVerificationLink: jest.fn().mockResolvedValue({ url: 'https://authority.example/v/1' }) };
    await expect(assessInvoicePrintability(integrationsWith(adapter), record())).resolves.toEqual({
      printable: false,
      verificationUrl: 'https://authority.example/v/1',
    });
  });

  it('should answer not printable when the provider has neither a renderer nor a link', async () => {
    await expect(assessInvoicePrintability(integrationsWith({}), record())).resolves.toEqual(NOT_PRINTABLE);
  });

  it('should degrade to not printable and warn when the adapter cannot be resolved', async () => {
    const integrations = {
      getCapabilityAdapter: jest.fn().mockRejectedValue(new Error('disabled')),
    } as unknown as IIntegrationsService;
    const logger = { warn: jest.fn() };
    await expect(assessInvoicePrintability(integrations, record(), logger)).resolves.toEqual(NOT_PRINTABLE);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('conn-1'));
  });
});
