import type {
  ShopifyReturnLineNode,
  ShopifyReturnNode,
} from '../../../domain/types/shopify-return.types';
import {
  mapShopifyReasonHandle,
  mapShopifyReturnToIncoming,
} from '../shopify-incoming-return.mapper';

function returnLine(overrides: Partial<ShopifyReturnLineNode> = {}): ShopifyReturnLineNode {
  return {
    __typename: 'ReturnLineItem',
    id: 'gid://shopify/ReturnLineItem/501',
    quantity: 1,
    returnReasonDefinition: { handle: 'size-too-small', name: 'Size too small' },
    fulfillmentLineItem: {
      lineItem: {
        id: 'gid://shopify/LineItem/31',
        sku: 'TSHIRT-L',
        name: 'T-shirt - L',
        variant: { id: 'gid://shopify/ProductVariant/41' },
        discountedUnitPriceAfterAllDiscountsSet: {
          shopMoney: { amount: '76.49', currencyCode: 'PLN' },
        },
      },
    },
    ...overrides,
  };
}

function shopifyReturn(overrides: Partial<ShopifyReturnNode> = {}): ShopifyReturnNode {
  return {
    __typename: 'Return',
    id: 'gid://shopify/Return/77',
    name: '#1019-R1',
    status: 'OPEN',
    createdAt: '2026-11-05T10:00:00Z',
    order: { id: 'gid://shopify/Order/1019', name: '#1019' },
    returnLineItems: { nodes: [returnLine()] },
    ...overrides,
  };
}

describe('mapShopifyReturnToIncoming', () => {
  it('should carry the return with its order, raw status and each line as the source reports it', () => {
    const incoming = mapShopifyReturnToIncoming(shopifyReturn());

    expect(incoming).toMatchObject({
      externalReturnId: '77',
      externalOrderId: '1019',
      referenceNumber: '#1019-R1',
      rawStatus: 'OPEN',
      createdAt: '2026-11-05T10:00:00Z',
      isTerminalAtSource: false,
    });
    expect(incoming.lines).toEqual([
      expect.objectContaining({
        externalLineId: '501',
        sku: 'TSHIRT-L',
        name: 'T-shirt - L',
        quantity: 1,
        unitPrice: 76.49,
        reasonRaw: 'other',
      }),
    ]);
  });

  it('should leave the offer id unset so core matches the line by sku', () => {
    const incoming = mapShopifyReturnToIncoming(shopifyReturn());

    expect(incoming.lines[0]).not.toHaveProperty('offerId');
  });

  it.each(['CLOSED', 'DECLINED', 'CANCELED'])(
    'should mark a %s return as terminal at the source',
    (status) => {
      expect(mapShopifyReturnToIncoming(shopifyReturn({ status })).isTerminalAtSource).toBe(true);
    }
  );

  it('should report only a CANCELED return as cancelled at the source (#4624)', () => {
    expect(
      mapShopifyReturnToIncoming(shopifyReturn({ status: 'CANCELED' })).isCancelledAtSource
    ).toBe(true);
    expect(
      mapShopifyReturnToIncoming(shopifyReturn({ status: 'DECLINED' })).isCancelledAtSource
    ).toBe(false);
    expect(mapShopifyReturnToIncoming(shopifyReturn({ status: 'OPEN' })).isCancelledAtSource).toBe(
      false
    );
  });

  it('should report a return as declined at the source only when Shopify says DECLINED (#4624)', () => {
    expect(
      mapShopifyReturnToIncoming(shopifyReturn({ status: 'DECLINED' })).isDeclinedAtSource
    ).toBe(true);
    expect(
      mapShopifyReturnToIncoming(shopifyReturn({ status: 'CANCELED' })).isDeclinedAtSource
    ).toBe(false);
    expect(mapShopifyReturnToIncoming(shopifyReturn({ status: 'OPEN' })).isDeclinedAtSource).toBe(
      false
    );
  });

  it('should keep an unverified line with its quantity and no identity, so the return is not reported smaller', () => {
    const incoming = mapShopifyReturnToIncoming(
      shopifyReturn({
        returnLineItems: {
          nodes: [
            {
              __typename: 'UnverifiedReturnLineItem',
              id: 'gid://shopify/UnverifiedReturnLineItem/9',
              quantity: 2,
            },
          ],
        },
      })
    );

    expect(incoming.lines).toEqual([expect.objectContaining({ externalLineId: '9', quantity: 2 })]);
    expect(incoming.lines[0]).not.toHaveProperty('sku');
    expect(incoming.lines[0]).not.toHaveProperty('unitPrice');
    expect(incoming.lines[0]).not.toHaveProperty('reasonRaw');
  });

  it('should report a return with no order as unattributed rather than guessing one', () => {
    expect(mapShopifyReturnToIncoming(shopifyReturn({ order: null })).externalOrderId).toBeNull();
  });
});

describe('Shopify return reason handles', () => {
  it.each([
    ['changed-my-mind', 'withdrawal'],
    ['item-not-as-described', 'not_as_described'],
    ['received-the-wrong-item', 'wrong_item'],
    ['damaged-or-defective', 'defective'],
    ['damaged-packaging', 'defective'],
    ['breaks-easily', 'defective'],
    ['size-too-small', 'other'],
    ['other-reason', 'other'],
    ['unknown', 'other'],
    ['toString', 'other'],
  ])('should map the handle %s onto %s', (handle, expected) => {
    expect(mapShopifyReasonHandle(handle)).toBe(expected);
  });

  it('should set the mapped reason on the line and keep the original handle on the raw line', () => {
    const line = returnLine({
      returnReasonDefinition: { handle: 'damaged-or-defective', name: 'Damaged or defective' },
    });
    const incoming = mapShopifyReturnToIncoming(
      shopifyReturn({ returnLineItems: { nodes: [line] } })
    );

    expect(incoming.lines[0].reasonRaw).toBe('defective');
    expect(incoming.lines[0].raw).toBe(line);
  });

  it('should keep the handle as the source code, the definition name as its label, and the customer note (#4624)', () => {
    const line = returnLine({
      customerNote: '  Za mały rozmiar  ',
      returnReasonNote: 'ignored when a customer note exists',
    });
    const incoming = mapShopifyReturnToIncoming(
      shopifyReturn({ returnLineItems: { nodes: [line] } })
    );

    expect(incoming.lines[0]).toMatchObject({
      reasonRaw: 'other',
      reasonCode: 'size-too-small',
      reasonLabel: 'Size too small',
      buyerComment: 'Za mały rozmiar',
    });
  });

  it('should fall back to the return reason note when the customer left no note', () => {
    const line = returnLine({ customerNote: null, returnReasonNote: 'Kolor inny niż na zdjęciu' });
    const incoming = mapShopifyReturnToIncoming(
      shopifyReturn({ returnLineItems: { nodes: [line] } })
    );

    expect(incoming.lines[0].buyerComment).toBe('Kolor inny niż na zdjęciu');
  });

  it('should leave the reason unset when the line carries no reason', () => {
    const incoming = mapShopifyReturnToIncoming(
      shopifyReturn({ returnLineItems: { nodes: [returnLine({ returnReasonDefinition: null })] } })
    );

    expect(incoming.lines[0]).not.toHaveProperty('reasonRaw');
  });
});
