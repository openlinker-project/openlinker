/**
 * DhlSetupForm tests
 *
 * The wizard sends the fixed DHL create payload, then runs the connection
 * test and shows DHL's own answer when it fails.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { DhlSetupForm } from './dhl-setup-form';

afterEach(cleanup);

async function fillAndCreate(): Promise<void> {
  fireEvent.change(screen.getByLabelText('Connection name'), { target: { value: 'DHL main' } });
  fireEvent.change(screen.getByLabelText('API key name'), { target: { value: 'OPENLINKER_test' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
  fireEvent.change(screen.getByLabelText('Environment'), { target: { value: 'production' } });
  fireEvent.change(screen.getByLabelText('Customer number'), { target: { value: '1234567' } });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));

  fireEvent.change(await screen.findByLabelText('Street'), { target: { value: 'Magazynowa' } });
  fireEvent.change(screen.getByLabelText('House number'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Warszawa' } });
  fireEvent.change(screen.getByLabelText('Postal code'), { target: { value: '00-001' } });
  fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '+48111222333' } });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));

  fireEvent.click(await screen.findByRole('button', { name: 'Create connection' }));
}

describe('DhlSetupForm', () => {
  it('should refuse a customer number that is not 7 digits', async () => {
    renderWithProviders(<DhlSetupForm />);

    fireEvent.change(screen.getByLabelText('Customer number'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Customer number must be 7 digits')).toBeInTheDocument();
  });

  it('should send the DHL payload and show the passed test', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'conn-dhl', name: 'DHL main' });
    const test = vi.fn().mockResolvedValue({ success: true, message: 'ok', latencyMs: 120, outcome: 'ok' });
    const apiClient = createMockApiClient({ connections: { create, test } });
    renderWithProviders(<DhlSetupForm />, { apiClient });

    await fillAndCreate();

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: 'DHL main',
        platformType: 'dhl',
        adapterKey: 'dhl.parcel.webapi2.v1',
        credentials: { username: 'OPENLINKER_test', password: 'secret' },
        config: {
          environment: 'production',
          accountNumber: '1234567',
          labelType: 'BLP',
          senderAddress: {
            street: 'Magazynowa',
            houseNumber: '1',
            city: 'Warszawa',
            postalCode: '00-001',
            phone: '+48111222333',
          },
        },
      }),
    );
    expect(test).toHaveBeenCalledWith('conn-dhl');
    expect(await screen.findByText('Connection test passed')).toBeInTheDocument();
  });

  it("should show DHL's message when the connection test fails", async () => {
    const create = vi.fn().mockResolvedValue({ id: 'conn-dhl', name: 'DHL main' });
    const test = vi.fn().mockResolvedValue({
      success: false,
      message: 'DHL fault 100: Brak autoryzacji',
      latencyMs: 80,
      outcome: 'unauthorized',
    });
    const apiClient = createMockApiClient({ connections: { create, test } });
    renderWithProviders(<DhlSetupForm />, { apiClient });

    await fillAndCreate();

    expect(await screen.findByText('Connection test failed')).toBeInTheDocument();
    expect(screen.getByText(/DHL fault 100: Brak autoryzacji/)).toBeInTheDocument();
  });
});
