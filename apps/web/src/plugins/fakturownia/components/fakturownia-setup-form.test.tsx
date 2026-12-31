import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { FakturowniaSetupForm } from './fakturownia-setup-form';

const CREATED = { id: 'conn-1', name: 'Sklep', config: { subdomain: 'acme' } };
const ACCOUNTS = [{ id: '1', accountNumber: 'PL61', bankName: 'Santander', isDefault: true }];

function fill(values: Record<string, string>): void {
  for (const [label, value] of Object.entries(values)) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(screen.getByRole('button', { name: 'Connect Fakturownia' }));
}

const VALID = {
  'Connection name': 'Sklep',
  'Account name in Fakturownia': 'https://acme.fakturownia.pl/',
  'API token': 'tok',
};

describe('FakturowniaSetupForm', () => {
  afterEach(cleanup);

  it('should name what is missing and create nothing', async () => {
    const create = vi.fn();
    renderWithProviders(<FakturowniaSetupForm />, {
      apiClient: createMockApiClient({ connections: { create } }),
    });
    fill({ 'Account name in Fakturownia': 'evil.com' });
    expect((await screen.findAllByText('Enter a connection name.'))[0]).toBeInTheDocument();
    expect(screen.getAllByText('Enter the API token.')[0]).toBeInTheDocument();
    expect(screen.getAllByText(/Enter only the account name/)[0]).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('should create the connection, test it, and save the picked bank account', async () => {
    const create = vi.fn().mockResolvedValue(CREATED);
    const test = vi.fn().mockResolvedValue({ success: true, status: 200, message: 'ok', latencyMs: 5 });
    const update = vi.fn().mockResolvedValue(CREATED);
    const getBankAccounts = vi.fn().mockResolvedValue(ACCOUNTS);
    renderWithProviders(<FakturowniaSetupForm />, {
      apiClient: createMockApiClient({ connections: { create, test, update, getBankAccounts } }),
    });
    fill(VALID);

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: 'Sklep',
        platformType: 'fakturownia',
        adapterKey: 'fakturownia.api.v1',
        credentials: { apiToken: 'tok' },
        config: { subdomain: 'acme', defaultPaymentMethod: 'transfer' },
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
          subdomain: 'acme',
          bankAccount: { id: '1', accountNumber: 'PL61', bankName: 'Santander' },
        },
      }),
    );
  });

  it('should show a refused token right after the connection is created', async () => {
    const test = vi.fn().mockResolvedValue({
      success: false,
      status: 401,
      outcome: 'unauthorized',
      message: 'x',
      latencyMs: 5,
    });
    renderWithProviders(<FakturowniaSetupForm />, {
      apiClient: createMockApiClient({
        connections: { create: vi.fn().mockResolvedValue(CREATED), test },
      }),
    });
    fill(VALID);
    expect(await screen.findByText('Connection test failed')).toBeInTheDocument();
    expect(screen.getByText(/Correct the account name or the token/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Bank account for transfer invoices')).not.toBeInTheDocument();
  });
});
