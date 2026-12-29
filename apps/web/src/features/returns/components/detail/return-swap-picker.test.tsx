/**
 * ReturnSwapPicker (#4624 E5): the catalogue search behind "Wymiana na".
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { getMessages } from '../../../../shared/i18n';
import { ReturnSwapPicker } from './return-swap-picker';

const copy = getMessages('returns').swap;

afterEach(cleanup);

function setup(products: Record<string, unknown>): { setItems: ReturnType<typeof vi.fn> } {
  const setItems = vi.fn();
  const apiClient = createMockApiClient({ products });
  renderWithProviders(
    <ReturnSwapPicker items={[]} setItems={setItems} currency="PLN" shopId="shop_1" />,
    { apiClient }
  );
  return { setItems };
}

describe('ReturnSwapPicker', () => {
  it('should search the shop catalogue and add a single-variant product when it is picked', async () => {
    const listRows = vi
      .fn()
      .mockResolvedValue({ items: [{ id: 'p1', name: 'Kubek', price: 20 }], hasMore: false });
    const getById = vi
      .fn()
      .mockResolvedValue({
        id: 'p1',
        name: 'Kubek',
        price: 20,
        variants: [{ id: 'v1', sku: 'K-1', price: 20 }],
      });
    const { setItems } = setup({ listRows, getById });

    await userEvent.type(screen.getByRole('textbox', { name: copy.searchLabel }), 'Kubek');
    await userEvent.click(await screen.findByRole('option', { name: /Kubek/ }));

    await waitFor(() =>
      expect(setItems).toHaveBeenCalledWith([{ variantId: 'v1', name: 'Kubek', price: 20, qty: 1 }])
    );
    expect(listRows).toHaveBeenCalledWith(
      expect.objectContaining({ search: 'Kubek', connectionId: 'shop_1' }),
      { limit: 6, offset: 0 }
    );
  });

  it('should say the search failed when the catalogue cannot be read', async () => {
    setup({ listRows: vi.fn().mockRejectedValue(new Error('boom')) });

    await userEvent.type(screen.getByRole('textbox', { name: copy.searchLabel }), 'Kubek');

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('should say the product could not be loaded when picking it fails', async () => {
    const { setItems } = setup({
      listRows: vi
        .fn()
        .mockResolvedValue({ items: [{ id: 'p1', name: 'Kubek', price: 20 }], hasMore: false }),
      getById: vi.fn().mockRejectedValue(new Error('boom')),
    });

    await userEvent.type(screen.getByRole('textbox', { name: copy.searchLabel }), 'Kubek');
    await userEvent.click(await screen.findByRole('option', { name: /Kubek/ }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(setItems).not.toHaveBeenCalled();
  });
});
