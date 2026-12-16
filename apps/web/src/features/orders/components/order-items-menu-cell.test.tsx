import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderItemsMenuCell, orderItemImage } from './order-items-menu-cell';
import { renderWithProviders } from '../../../test/test-utils';
import type { ParsedOrderItem } from '../api/order-snapshot.schema';

const ORDER_ID = 'ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9';

const items: ParsedOrderItem[] = [
  { id: 'i1', quantity: 2, price: 34.5, name: 'Kubek Rainbow', sku: 'KUB-RB', imageUrl: 'https://cdn.example.test/kubek.jpg' },
  { id: 'i2', quantity: 1, price: 120, name: 'Patera Szara', sku: 'PAT-28' },
  { id: 'i3', quantity: 3, price: 10, name: 'Talerz', sku: 'TAL-27' },
];

describe('OrderItemsMenuCell', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('should lead with the first product, its quantity and how many other products there are', () => {
    renderWithProviders(<OrderItemsMenuCell orderId={ORDER_ID} orderNumber="ALG-1" items={items} currency="PLN" />);

    // The accessible name starts with the visible text (WCAG 2.5.3 Label in Name).
    const trigger = screen.getByRole('button', { name: '2 × Kubek Rainbow and 2 other products, order ALG-1' });
    expect(within(trigger).getByText('2 × Kubek Rainbow')).toBeInTheDocument();
    expect(within(trigger).getByText('and 2 other products')).toBeInTheDocument();
    expect(trigger.querySelector('.product-thumbnail img')).toHaveAttribute('src', 'https://cdn.example.test/kubek.jpg');
    // The order number is in the menu now, not on the row.
    expect(screen.queryByRole('link', { name: 'ALG-1' })).toBeNull();
  });

  it('should open a menu with the order pill, the buyer, every line and an open action', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <OrderItemsMenuCell orderId={ORDER_ID} orderNumber="ALG-1" items={items} currency="PLN" buyer="Anna Kowalska" city="Kraków" />,
    );

    await user.click(screen.getByRole('button', { name: '2 × Kubek Rainbow and 2 other products, order ALG-1' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('ALG-1')).toBeInTheDocument();
    expect(within(menu).getByText('Anna Kowalska · Kraków')).toBeInTheDocument();
    expect(within(menu).getByText('Products · 6 pcs')).toBeInTheDocument();
    expect(within(menu).getByText('PAT-28')).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Open order' })).toBeInTheDocument();

    // userEvent installs its own clipboard, so stub it after the menu is open.
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Copy internal order ID for order ALG-1' }));
    expect(writeText).toHaveBeenCalledWith(ORDER_ID);
    expect(await within(menu).findByRole('menuitem', { name: 'Copied internal order ID for order ALG-1' })).toBeInTheDocument();
  });

  it('should reach Copy order ID and Open order with the keyboard alone', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(<OrderItemsMenuCell orderId={ORDER_ID} orderNumber="ALG-1" items={items} currency="PLN" />);

    screen.getByRole('button', { name: /order ALG-1$/ }).focus();
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    await user.keyboard('{ArrowDown}');
    expect(within(menu).getByRole('menuitem', { name: 'Copy internal order ID for order ALG-1' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(writeText).toHaveBeenCalledWith(ORDER_ID);

    await user.keyboard('{ArrowDown}');
    expect(within(menu).getByRole('menuitem', { name: 'Open order' })).toHaveFocus();
  });

  it('should say "and 1 other product" for a two-line order', () => {
    renderWithProviders(<OrderItemsMenuCell orderId={ORDER_ID} orderNumber="ALG-1" items={items.slice(1)} />);
    expect(screen.getByText('Patera Szara')).toBeInTheDocument();
    expect(screen.getByText('and 1 other product')).toBeInTheDocument();
  });
});

describe('orderItemImage', () => {
  it("should prefer the order's own picture, then the variant's, then the product's", () => {
    expect(orderItemImage({ id: 'a', quantity: 1, price: 1, imageUrl: 'https://x/y.jpg', variantId: 'v1' })).toEqual({
      kind: 'url',
      src: 'https://x/y.jpg',
    });
    expect(orderItemImage({ id: 'a', quantity: 1, price: 1, variantId: 'ol_variant_1', productId: 'ol_product_1' })).toEqual({
      kind: 'proxy',
      src: '/products/variants/ol_variant_1/images/0',
    });
    expect(orderItemImage({ id: 'a', quantity: 1, price: 1, productId: 'ol_product_1' })).toEqual({
      kind: 'proxy',
      src: '/products/ol_product_1/images/0',
    });
    expect(orderItemImage({ id: 'a', quantity: 1, price: 1 })).toBeNull();
  });
});
