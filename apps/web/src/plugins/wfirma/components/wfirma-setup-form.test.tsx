import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { WfirmaSetupForm } from './wfirma-setup-form';

const CREATED = { id: 'conn-1', name: 'Sklep', config: { companyId: '55' } };
const ACCOUNTS = [{ id: '1', accountNumber: 'PL61', bankName: 'Santander', isDefault: true }];

function fill(values: Record<string, string>): void {
  for (const [label, value] of Object.entries(values)) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(screen.getByRole('button', { name: 'Connect wFirma' }));
}

const VALID = {
  'Connection name': 'Sklep',
  'Access key (accessKey)': 'acc',
  'Secret key (secretKey)': 'sec',
  'Application key (appKey)': ' app ',
  'Company ID in wFirma': ' 55 ',
};

describe('WfirmaSetupForm', () => {
  afterEach(cleanup);

  it('should name what is missing and create nothing', async () => {
    const create = vi.fn();
    renderWithProviders(<WfirmaSetupForm />, {
      apiClient: createMockApiClient({ connections: { create } }),
    });
    fill({ 'Company ID in wFirma': '55a' });
    expect((await screen.findAllByText('Enter a connection name.'))[0]).toBeInTheDocument();
    for (const text of [
      'Enter the access key.',
      'Enter the secret key.',
      'Enter the application key.',
      'Enter the company ID, digits only.',
    ]) {
      expect(screen.getAllByText(text)[0]).toBeInTheDocument();
    }
    expect(create).not.toHaveBeenCalled();
  });

  it('should create the connection, test it, and save the picked bank account', async () => {
    const create = vi.fn().mockResolvedValue(CREATED);
    const test = vi.fn().mockResolvedValue({ success: true, status: 200, message: 'ok', latencyMs: 5 });
    const update = vi.fn().mockResolvedValue(CREATED);
    const getBankAccounts = vi.fn().mockResolvedValue(ACCOUNTS);
    renderWithProviders(<WfirmaSetupForm />, {
      apiClient: createMockApiClient({ connections: { create, test, update, getBankAccounts } }),
    });
    fill(VALID);

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: 'Sklep',
        platformType: 'wfirma',
        adapterKey: 'wfirma.api2.v1',
        credentials: { accessKey: 'acc', secretKey: 'sec', appKey: 'app' },
        config: { companyId: '55', defaultPaymentMethod: 'transfer' },
      }),
    );
    expect(await screen.findByText('Connection works')).toBeInTheDocument();
    expect(test).toHaveBeenCalledWith('conn-1');

    fireEvent.change(await screen.findByLabelText('Bank account for transfer invoices'), {
      target: { value: '1' },
    });
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('conn-1', {
        config: {
          companyId: '55',
          bankAccount: { id: '1', accountNumber: 'PL61', bankName: 'Santander' },
        },
      }),
    );
  });

  it('should show refused keys right after the connection is created', async () => {
    const test = vi.fn().mockResolvedValue({
      success: false,
      status: 401,
      outcome: 'unauthorized',
      message: 'x',
      latencyMs: 5,
    });
    renderWithProviders(<WfirmaSetupForm />, {
      apiClient: createMockApiClient({
        connections: { create: vi.fn().mockResolvedValue(CREATED), test },
      }),
    });
    fill(VALID);
    expect(await screen.findByText('Connection test failed')).toBeInTheDocument();
    expect(screen.getByText(/Correct the keys or the company ID/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Bank account for transfer invoices')).not.toBeInTheDocument();
  });
});
