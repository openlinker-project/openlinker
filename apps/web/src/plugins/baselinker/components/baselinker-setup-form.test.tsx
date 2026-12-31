/**
 * BaselinkerSetupForm tests (#4709)
 *
 * The wizard names a wrong token before anything is saved, lets the operator pick
 * the catalogue and price group by name, and sends Base's numeric ids.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { ApiClient } from '../../../app/api/api-client';
import type { BaselinkerApi } from '../../../features/baselinker';
import { ApiError } from '../../../shared/api/api-error';
import {
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { BASELINKER_CATALOGUES } from '../baselinker.mocks';
import { BaselinkerSetupForm } from './baselinker-setup-form';

afterEach(cleanup);

type ConnectionsApi = ApiClient['connections'];
type ListForToken = BaselinkerApi['listCataloguesForToken'];
type TestConnection = ConnectionsApi['test'];

function setup(
  options: { listCataloguesForToken?: Mock<ListForToken>; test?: Mock<TestConnection> } = {}
): {
  listCataloguesForToken: Mock<ListForToken>;
  create: Mock<ConnectionsApi['create']>;
  test: Mock<TestConnection>;
} {
  const listCataloguesForToken =
    options.listCataloguesForToken ??
    vi.fn<ListForToken>().mockResolvedValue(BASELINKER_CATALOGUES);
  const create = vi
    .fn<ConnectionsApi['create']>()
    .mockResolvedValue({ ...sampleConnection, id: 'conn-base', name: 'Base main' });
  const test =
    options.test ??
    vi
      .fn<TestConnection>()
      .mockResolvedValue({ success: true, message: 'ok', latencyMs: 90, outcome: 'ok' });
  renderWithProviders(<BaselinkerSetupForm />, {
    apiClient: createMockApiClient({
      baselinker: { listCataloguesForToken },
      connections: { create, test },
    }),
  });
  return { listCataloguesForToken, create, test };
}

function fillAccount(): void {
  fireEvent.change(screen.getByLabelText('Connection name'), { target: { value: 'Base main' } });
  fireEvent.change(screen.getByLabelText('API token'), { target: { value: ' secret-token ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
}

async function createWithDefaults(): Promise<void> {
  fillAccount();
  await screen.findByLabelText('Catalogue');
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Create connection' }));
}

describe('BaselinkerSetupForm', () => {
  it('should ask for a name and a token before it reads Base', async () => {
    const { listCataloguesForToken } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('API token is required')).toBeInTheDocument();
    expect(listCataloguesForToken).not.toHaveBeenCalled();
  });

  it.each([
    ['a wrong token', 'BASE_TOKEN_REJECTED', /Base did not accept this API token/],
    ['a blocked account', 'BASE_ACCOUNT_BLOCKED', /Base has blocked this account/],
  ])('should name %s and stay on the first step', async (_case, code, text) => {
    setup({
      listCataloguesForToken: vi
        .fn<ListForToken>()
        .mockRejectedValue(new ApiError('Bad request', 400, { code, message: 'Bad request' })),
    });

    fillAccount();

    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByLabelText('Catalogue')).toBeNull();
    expect(screen.getByLabelText('API token')).toBeInTheDocument();
  });

  it('should say so when the account has no catalogue', async () => {
    setup({ listCataloguesForToken: vi.fn<ListForToken>().mockResolvedValue([]) });

    fillAccount();

    expect(await screen.findByText('This Base account has no catalogue')).toBeInTheDocument();
    expect(screen.queryByLabelText('Catalogue')).toBeNull();
  });

  it('should pre-select the default catalogue with its own price group and language', async () => {
    const { listCataloguesForToken } = setup();

    fillAccount();

    expect(await screen.findByLabelText('Catalogue')).toHaveValue('307');
    expect(screen.getByLabelText('Price group')).toHaveValue('106');
    expect(screen.getByLabelText('Language')).toHaveValue('pl');
    expect(
      within(screen.getByLabelText('Price group')).getByText('Retail (PLN)')
    ).toBeInTheDocument();
    expect(listCataloguesForToken).toHaveBeenCalledWith('secret-token');
  });

  it('should offer the price groups and languages of the catalogue that is picked', async () => {
    setup();

    fillAccount();
    fireEvent.change(await screen.findByLabelText('Catalogue'), { target: { value: '308' } });

    await waitFor(() => expect(screen.getByLabelText('Price group')).toHaveValue('105'));
    expect(screen.getByLabelText('Language')).toHaveValue('en');
    expect(within(screen.getByLabelText('Price group')).getAllByRole('option')).toHaveLength(1);
  });

  it('should keep the pick when the operator goes back and forward', async () => {
    setup();

    fillAccount();
    fireEvent.change(await screen.findByLabelText('Catalogue'), { target: { value: '308' } });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));

    expect(await screen.findByLabelText('Catalogue')).toHaveValue('308');
  });

  it('should send numeric ids, create a products-only connection and show the passed test', async () => {
    const { create, test } = setup();

    await createWithDefaults();

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: 'Base main',
        platformType: 'baselinker',
        adapterKey: 'baselinker.api.v1',
        credentials: { token: 'secret-token' },
        config: { inventoryId: 307, priceGroupId: 106, language: 'pl' },
        enabledCapabilities: ['ProductMaster'],
      })
    );
    expect(await screen.findByText('Connection test passed')).toBeInTheDocument();
    expect(test).toHaveBeenCalledWith('conn-base');
    expect(screen.getByRole('link', { name: 'Products' })).toHaveAttribute('href', '/products');
  });

  it('should follow the stock of a picked warehouse only when the operator ticks it', async () => {
    const { create } = setup();

    fillAccount();
    await screen.findByLabelText('Catalogue');
    expect(screen.getByLabelText('Stock from')).toHaveValue('');
    expect(screen.getByLabelText('Follow stock from Base')).not.toBeChecked();
    fireEvent.change(screen.getByLabelText('Stock from'), { target: { value: 'bl_207' } });
    fireEvent.click(screen.getByLabelText('Follow stock from Base'));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    const createButton = await screen.findByRole('button', { name: 'Create connection' });
    expect(screen.getByText('Outlet store')).toBeInTheDocument();
    fireEvent.click(createButton);

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          config: { inventoryId: 307, priceGroupId: 106, language: 'pl', warehouseId: 'bl_207' },
          enabledCapabilities: ['ProductMaster', 'InventoryMaster'],
        })
      )
    );
  });

  it('should save the choices named for variant names with their separator', async () => {
    const { create } = setup();

    fillAccount();
    await screen.findByLabelText('Catalogue');
    expect(screen.queryByLabelText('Separator in the variant name')).toBeNull();
    fireEvent.change(screen.getByLabelText('Choices in the variant name'), {
      target: { value: 'Colour, Size' },
    });
    expect(await screen.findByLabelText('Separator in the variant name')).toHaveValue(',');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Colour, Size')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Create connection' }));

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          config: {
            inventoryId: 307,
            priceGroupId: 106,
            language: 'pl',
            variantAxes: ['Colour', 'Size'],
            variantSeparator: ',',
          },
        })
      )
    );
  });

  it('should refuse two choices with the same name', async () => {
    setup();

    fillAccount();
    fireEvent.change(await screen.findByLabelText('Choices in the variant name'), {
      target: { value: 'Colour, colour' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Each choice needs a different name')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create connection' })).toBeNull();
  });

  it('should show why the connection test failed', async () => {
    setup({
      test: vi.fn<TestConnection>().mockResolvedValue({
        success: false,
        message: 'Price group 106 is not enabled in the Base catalogue',
        latencyMs: 40,
        outcome: 'misconfigured',
      }),
    });

    await createWithDefaults();

    expect(await screen.findByText('Connection test failed')).toBeInTheDocument();
    expect(screen.getByText(/Price group 106 is not enabled/)).toBeInTheDocument();
  });
});
