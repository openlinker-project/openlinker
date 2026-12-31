/**
 * PrestaShop Order Processor Manager — createOrder
 *
 * Unit tests for the order-creation path (customer/product/variant id
 * resolution, cart + validateOrder import, source-authoritative line pricing,
 * synthetic-variant coercion, error wrapping). Split from the former 2279-line
 * adapter spec (#976); shared mocks/adapter/builders live in the sibling
 * factory at src/__tests__/mocks.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/__tests__
 */
import {
  createOrderProcessorManagerHarness,
  createTestOrder,
  OL_DYNAMIC_CARRIER_ID,
  IMPORT_ORDER_STATE_ID,
  type OrderProcessorHarness,
} from '../../../__tests__/mocks/prestashop-order-processor-manager.factory';
import {
  PrestashopApiException,
  PrestashopTaxRateUnknownException,
  PrestashopCurrencyUnknownException,
} from '@openlinker/integrations-prestashop';
import { PrestashopOlModuleException } from '../../../domain/exceptions/prestashop-ol-module.exception';
import { PrestashopAmbiguousWriteException } from '../../../domain/exceptions/prestashop-ambiguous-write.exception';
import type { OrderCreate } from '@openlinker/core/orders';
import type { PrestashopOrder } from '../../mappers/prestashop.mapper.interface';
import { derivePrestashopOrderReference } from '../../mappers/prestashop-order-reference';
import { Logger } from '@openlinker/shared/logging';

describe('PrestashopOrderProcessorManagerAdapter — createOrder', () => {
  let adapter: OrderProcessorHarness['adapter'];
  let mockHttpClient: OrderProcessorHarness['mockHttpClient'];
  let mockIdentifierMapping: OrderProcessorHarness['mockIdentifierMapping'];
  let mockOrderMapper: OrderProcessorHarness['mockOrderMapper'];
  let mockCurrencyResolver: OrderProcessorHarness['mockCurrencyResolver'];
  let mockTaxRateResolver: OrderProcessorHarness['mockTaxRateResolver'];
  let mockCustomerProjectionRepository: OrderProcessorHarness['mockCustomerProjectionRepository'];
  let mockCustomerProvisioner: OrderProcessorHarness['mockCustomerProvisioner'];
  let mockOpenLinkerModuleClient: OrderProcessorHarness['mockOpenLinkerModuleClient'];
  let connection: OrderProcessorHarness['connection'];
  let setCreateResourceDispatch: OrderProcessorHarness['setCreateResourceDispatch'];

  beforeEach(() => {
    ({
      adapter,
      mockHttpClient,
      mockIdentifierMapping,
      mockOrderMapper,
      mockCurrencyResolver,
      mockTaxRateResolver,
      mockCustomerProjectionRepository,
      mockCustomerProvisioner,
      mockOpenLinkerModuleClient,
      connection,
      setCreateResourceDispatch,
    } = createOrderProcessorManagerHarness());
  });

  describe('createOrder', () => {
    it('should create order successfully with all IDs resolved', async () => {
      const order = createTestOrder();
      const externalCustomerId = '42';
      const externalProductId1 = '100';
      const externalProductId2 = '200';
      const externalVariantId = '300';

      // Mock customer ID resolution
      mockIdentifierMapping.getExternalIds = jest
        .fn()
        .mockImplementation((entityType, internalId) => {
          if (entityType === 'Customer' && internalId === 'internal-customer-123') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalCustomerId,
                entityType: 'Customer',
              },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-456') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalProductId1,
                entityType: 'Product',
              },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-789') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalProductId2,
                entityType: 'Product',
              },
            ]);
          }
          if (entityType === 'ProductVariant' && internalId === 'internal-variant-789') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalVariantId,
                entityType: 'Product',
              },
            ]);
          }
          return Promise.resolve([]);
        });

      // Mock cart and order creation
      const createdCart = { id: '123' };
      const createdOrder: PrestashopOrder = {
        id: '999',
        reference: order.orderNumber,
      };
      setCreateResourceDispatch(createdCart, createdOrder);

      // Mock identifier mapping creation
      mockIdentifierMapping.createMapping = jest.fn().mockResolvedValue(undefined);

      const result = await adapter.createOrder(order);

      expect(mockIdentifierMapping.getExternalIds).toHaveBeenCalledWith(
        'Customer',
        'internal-customer-123'
      );
      expect(mockIdentifierMapping.getExternalIds).toHaveBeenCalledWith(
        'Product',
        'internal-product-456'
      );
      expect(mockIdentifierMapping.getExternalIds).toHaveBeenCalledWith(
        'Product',
        'internal-product-789'
      );
      expect(mockIdentifierMapping.getExternalIds).toHaveBeenCalledWith(
        'ProductVariant',
        'internal-variant-789'
      );
      // #503: cart MUST be called with the same externalCarrierId as the
      // order body. PS resolves id_carrier from the cart, ignoring the order
      // body's field — so omitting it here lands every order at id_carrier=0.
      expect(mockOrderMapper.mapCartCreate).toHaveBeenCalledWith(
        order,
        externalCustomerId,
        expect.any(Map),
        expect.any(Map),
        undefined,
        undefined,
        1, // currencyId
        1, // langId
        OL_DYNAMIC_CARRIER_ID // #516: no mapping/default → OL Dynamic carrier fallback
      );
      expect(mockHttpClient.createResource).toHaveBeenCalledWith('carts', expect.any(Object));
      // Order INSERT is the OL module's validateOrder import (ADR-016 / #905),
      // NOT the raw WS POST /orders. cart id '123' → idCart 123; the mapped
      // order-state, authoritative total, and order reference flow through.
      expect(mockOpenLinkerModuleClient.importOrder).toHaveBeenCalledWith({
        idCart: 123,
        idOrderState: IMPORT_ORDER_STATE_ID,
        amountPaid: order.totals.total,
        paymentMethod: 'Check payment',
        // #3473 — sent as the derived, VARCHAR(9)-safe reference, not the raw
        // (14-char) orderNumber; both sides must derive to agree.
        orderReference: derivePrestashopOrderReference(order.orderNumber as string),
      });
      // #909: the adapter no longer writes the order mapping — OrderSyncService owns it.
      expect(mockIdentifierMapping.createMapping).not.toHaveBeenCalled();
      // Returns the destination-native PS order id (#909), not the internal id.
      expect(result).toEqual({
        orderId: '999',
        orderNumber: order.orderNumber,
      });
    });

    it('should not log any PII (name, street, phone, email, tax id) from the incoming order (#3474)', async () => {
      const order = createTestOrder({
        billingAddress: {
          firstName: 'Jan',
          lastName: 'Kowalski',
          address1: 'ul. Testowa 1',
          city: 'Warszawa',
          postalCode: '00-001',
          country: 'PL',
          phone: '+48500600700',
          taxId: '1234567890',
        },
        shippingAddress: {
          firstName: 'Jan',
          lastName: 'Kowalski',
          address1: 'ul. Testowa 1',
          city: 'Warszawa',
          postalCode: '00-001',
          country: 'PL',
          phone: '+48500600700',
        },
      });
      mockIdentifierMapping.getExternalIds = jest.fn().mockImplementation((entityType: string) => {
        if (entityType === 'Customer') {
          return Promise.resolve([{ connectionId: connection.id, externalId: '42', entityType }]);
        }
        if (entityType === 'Product') {
          return Promise.resolve([{ connectionId: connection.id, externalId: '100', entityType }]);
        }
        if (entityType === 'ProductVariant') {
          return Promise.resolve([{ connectionId: connection.id, externalId: '300', entityType }]);
        }
        return Promise.resolve([]);
      });
      setCreateResourceDispatch({ id: '123' }, { id: '999', reference: 'TEST-ORDER-001' } as PrestashopOrder);
      mockIdentifierMapping.createMapping = jest.fn().mockResolvedValue(undefined);
      const debugSpy = jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);

      await adapter.createOrder(order);

      const loggedLines = debugSpy.mock.calls.map((call) => String(call[0]));
      for (const line of loggedLines) {
        expect(line).not.toContain('Jan');
        expect(line).not.toContain('Kowalski');
        expect(line).not.toContain('ul. Testowa');
        expect(line).not.toContain('+48500600700');
        expect(line).not.toContain('1234567890');
      }
      debugSpy.mockRestore();
    });

    it('should recover the existing external order id on a PS duplicate-key error', async () => {
      const order = createTestOrder();
      mockIdentifierMapping.getExternalIds = jest
        .fn()
        .mockImplementation((entityType: string, internalId: string) => {
          if (entityType === 'Customer' && internalId === 'internal-customer-123') {
            return Promise.resolve([
              { connectionId: connection.id, externalId: '42', entityType: 'Customer' },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-456') {
            return Promise.resolve([
              { connectionId: connection.id, externalId: '100', entityType: 'Product' },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-789') {
            return Promise.resolve([
              { connectionId: connection.id, externalId: '200', entityType: 'Product' },
            ]);
          }
          if (entityType === 'ProductVariant' && internalId === 'internal-variant-789') {
            return Promise.resolve([
              { connectionId: connection.id, externalId: '300', entityType: 'ProductVariant' },
            ]);
          }
          return Promise.resolve([]);
        });
      // The reference lookup now runs BEFORE cart/pin creation (#3473), so a
      // pre-existing PrestaShop order is recovered proactively — cart
      // creation is never even attempted. `createResource('orders', ...)`
      // rejecting with a duplicate-key error is kept in the mock only to
      // prove the recovery path does NOT depend on reaching it.
      mockHttpClient.createResource = jest.fn().mockImplementation((resource: string) => {
        if (resource === 'carts') return Promise.resolve({ id: '123' });
        if (resource === 'specific_prices') return Promise.resolve({ id: 'sp_test' });
        if (resource === 'orders') {
          return Promise.reject(new Error('duplicate key value violates unique constraint'));
        }
        return Promise.resolve({ id: '1' });
      });
      mockHttpClient.listResources = jest
        .fn()
        .mockImplementation((resource: string, params?: { custom?: Record<string, unknown> }) => {
          if (resource === 'carriers' && params?.custom?.external_module_name === 'openlinker') {
            return Promise.resolve([{ id: OL_DYNAMIC_CARRIER_ID, active: '1', deleted: '0' }]);
          }
          if (resource === 'orders') {
            return Promise.resolve([{ id: '888', reference: 'TEST-ORDER-001' }]);
          }
          return Promise.resolve([]);
        });
      mockIdentifierMapping.createMapping = jest.fn().mockResolvedValue(undefined);

      const result = await adapter.createOrder(order);

      // Defense-in-depth recovery returns the recovered PS-native id (#909).
      expect(result.orderId).toBe('888');
      // #3473 — recovered BEFORE any cart/sidecar/pin row was created.
      expect(mockHttpClient.createResource).not.toHaveBeenCalledWith('carts', expect.anything());
      // The adapter still does not write the mapping — OrderSyncService owns it.
      expect(mockIdentifierMapping.createMapping).not.toHaveBeenCalled();
    });

    // The lines resolve before the customer step (#4773), so a customer test
    // needs mapped lines to reach it.
    const mapLinesWithCustomer = (
      customer: Array<{ connectionId: string; externalId: string; entityType: string }>
    ): void => {
      const lines: Record<string, Record<string, string>> = {
        Product: { 'internal-product-456': '100', 'internal-product-789': '200' },
        ProductVariant: { 'internal-variant-789': '300' },
      };
      mockIdentifierMapping.getExternalIds = jest
        .fn()
        .mockImplementation((entityType: string, internalId: string) => {
          if (entityType === 'Customer') return Promise.resolve(customer);
          const externalId = lines[entityType]?.[internalId];
          return Promise.resolve(
            externalId ? [{ connectionId: connection.id, externalId, entityType }] : []
          );
        });
    };

    it('should throw error when customer ID is missing', async () => {
      const order = createTestOrder({ customerId: undefined });
      mapLinesWithCustomer([]);

      await expect(adapter.createOrder(order)).rejects.toThrow(PrestashopApiException);
      await expect(adapter.createOrder(order)).rejects.toThrow('Customer ID is required');
    });

    it('should throw error when customer ID not found in PrestaShop', async () => {
      const order = createTestOrder();
      mapLinesWithCustomer([]);
      // When no external ID is found, code tries to provision customer, but projection is missing
      mockCustomerProjectionRepository.findById = jest.fn().mockResolvedValue(null);

      await expect(adapter.createOrder(order)).rejects.toThrow(PrestashopApiException);
      await expect(adapter.createOrder(order)).rejects.toThrow(
        'Cannot provision customer: customer projection not found or email missing'
      );
    });

    it('should throw error when customer ID found for different connection', async () => {
      const order = createTestOrder();
      mapLinesWithCustomer([
        {
          connectionId: 'other-connection-id',
          externalId: '42',
          entityType: 'Customer',
        },
      ]);
      // When no external ID is found for this connection, code tries to provision customer, but projection is missing
      mockCustomerProjectionRepository.findById = jest.fn().mockResolvedValue(null);

      await expect(adapter.createOrder(order)).rejects.toThrow(PrestashopApiException);
      await expect(adapter.createOrder(order)).rejects.toThrow(
        'Cannot provision customer: customer projection not found or email missing'
      );
    });

    it('should throw error when product ID not found in PrestaShop', async () => {
      const order = createTestOrder();
      mockIdentifierMapping.getExternalIds = jest
        .fn()
        .mockImplementation((entityType, internalId) => {
          if (entityType === 'Customer' && internalId === 'internal-customer-123') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: '42',
                entityType: 'Customer',
              },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-456') {
            return Promise.resolve([]); // Product not found
          }
          return Promise.resolve([]);
        });

      await expect(adapter.createOrder(order)).rejects.toThrow(PrestashopApiException);
      await expect(adapter.createOrder(order)).rejects.toThrow('Product not found in PrestaShop');
    });

    it('should throw and not call importOrder when a requested variant mapping is missing (#3472)', async () => {
      // Before #3472 this silently fell back to id_product_attribute=0 (the
      // base/default combination) — the wrong item, the wrong stock
      // decrement, possibly the wrong price, with no error raised. A missing
      // variant mapping must now refuse the order the same way a missing
      // PRODUCT mapping already does, so it goes through `awaiting_mapping`
      // instead of shipping the wrong combination.
      const order = createTestOrder();
      const externalCustomerId = '42';
      const externalProductId1 = '100';
      const externalProductId2 = '200';

      mockIdentifierMapping.getExternalIds = jest
        .fn()
        .mockImplementation((entityType, internalId) => {
          if (entityType === 'Customer' && internalId === 'internal-customer-123') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalCustomerId,
                entityType: 'Customer',
              },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-456') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalProductId1,
                entityType: 'Product',
              },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-789') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalProductId2,
                entityType: 'Product',
              },
            ]);
          }
          if (entityType === 'ProductVariant' && internalId === 'internal-variant-789') {
            return Promise.resolve([]); // Variant not found — must refuse, not default to 0.
          }
          return Promise.resolve([]);
        });

      mockIdentifierMapping.createMapping = jest.fn().mockResolvedValue(undefined);

      const error = await adapter.createOrder(order).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(PrestashopApiException);
      expect((error as Error).message).toContain('Variant not found in PrestaShop');
      expect(mockOpenLinkerModuleClient.importOrder).not.toHaveBeenCalled();
    });

    describe('a product OpenLinker published to the shop (#4773)', () => {
      // A shop that receives the catalogue through the publisher has no
      // `Product` / `ProductVariant` mapping for it: the publish leaves a
      // `ShopProduct` mapping keyed on the OpenLinker variant, whose external id
      // is `{productId}:{combinationId}` for a combination (#4728) or the bare
      // product id for a product of its own.
      type CreateCall = [string, Record<string, unknown>];
      const specificPriceFor = (productId: string): Record<string, unknown> | undefined =>
        ((mockHttpClient.createResource as jest.Mock).mock.calls as CreateCall[])
          .filter((c) => c[0] === 'specific_prices')
          .find((c) => c[1].id_product === productId)?.[1];

      const arrangeMappings = (map: Record<string, Record<string, string>>): void => {
        mockIdentifierMapping.getExternalIds = jest
          .fn()
          .mockImplementation((entityType: string, internalId: string) => {
            const externalId = map[entityType]?.[internalId];
            return Promise.resolve(
              externalId ? [{ connectionId: connection.id, externalId, entityType }] : []
            );
          });
        setCreateResourceDispatch(
          { id: '123' },
          { id: '999', reference: 'TEST-ORDER-001' } as PrestashopOrder
        );
      };

      const singleLineOrder = (): OrderCreate =>
        createTestOrder({
          items: [
            {
              id: 'item-1',
              productId: 'internal-product-456',
              variantId: 'internal-variant-789',
              quantity: 1,
              price: 29.99,
              sku: 'PROD-001-VAR-001',
            },
          ],
          totals: {
            subtotal: 29.99,
            tax: 0,
            shipping: 5.0,
            total: 34.99,
            currency: 'EUR',
            taxTreatment: 'inclusive',
          },
        });

      it('creates the order for a variant published as a combination of a shop product', async () => {
        arrangeMappings({
          Customer: { 'internal-customer-123': '42' },
          ShopProduct: { 'internal-variant-789': '69:62', 'internal-product-456': '69' },
          ShopProductVariant: { 'internal-variant-789': '62' },
        });

        await adapter.createOrder(singleLineOrder());

        const [, , productIds, variantIds] = (mockOrderMapper.mapCartCreate as jest.Mock).mock
          .calls[0] as [unknown, unknown, Map<string, string>, Map<string, string>];
        expect(productIds.get('internal-variant-789')).toBe('69');
        expect(variantIds.get('internal-variant-789')).toBe('62');
        expect(specificPriceFor('69')?.id_product_attribute).toBe(62);
        expect(mockOpenLinkerModuleClient.importOrder).toHaveBeenCalledTimes(1);
      });

      it('creates the order for a variant published as a product of its own', async () => {
        arrangeMappings({
          Customer: { 'internal-customer-123': '42' },
          ShopProduct: { 'internal-variant-789': '71' },
        });

        await adapter.createOrder(singleLineOrder());

        const [, , productIds, variantIds] = (mockOrderMapper.mapCartCreate as jest.Mock).mock
          .calls[0] as [unknown, unknown, Map<string, string>, Map<string, string>];
        expect(productIds.get('internal-variant-789')).toBe('71');
        expect(variantIds.has('internal-variant-789')).toBe(false);
        expect(specificPriceFor('71')?.id_product_attribute).toBe(0);
        expect(mockOpenLinkerModuleClient.importOrder).toHaveBeenCalledTimes(1);
      });

      it('keeps two variants of one product apart when each is a shop product of its own', async () => {
        arrangeMappings({
          Customer: { 'internal-customer-123': '42' },
          ShopProduct: { 'internal-variant-789': '71', 'internal-variant-790': '72' },
        });
        const twoSizes = singleLineOrder();
        twoSizes.items = [
          ...twoSizes.items,
          { ...twoSizes.items[0], id: 'item-2', variantId: 'internal-variant-790' },
        ];
        twoSizes.totals = { ...twoSizes.totals, subtotal: 59.98, total: 64.98 };

        await adapter.createOrder(twoSizes);

        expect(specificPriceFor('71')?.id_product_attribute).toBe(0);
        expect(specificPriceFor('72')?.id_product_attribute).toBe(0);
        expect(mockOpenLinkerModuleClient.importOrder).toHaveBeenCalledTimes(1);
      });

      it('keeps using the shop catalogue mapping when the product has one', async () => {
        arrangeMappings({
          Customer: { 'internal-customer-123': '42' },
          Product: { 'internal-product-456': '100' },
          ProductVariant: { 'internal-variant-789': '300' },
          ShopProduct: { 'internal-variant-789': '69:62' },
        });

        await adapter.createOrder(singleLineOrder());

        expect(specificPriceFor('100')?.id_product_attribute).toBe(300);
        expect(specificPriceFor('69')).toBeUndefined();
      });

      it('refuses a line the shop knows only as a choice of a product, with no variant', async () => {
        // Only the grouped product is published; without the variant there is
        // no combination to buy, and the base product is not the item ordered.
        arrangeMappings({
          Customer: { 'internal-customer-123': '42' },
          ShopProduct: { 'internal-product-456': '69' },
        });

        await expect(adapter.createOrder(singleLineOrder())).rejects.toThrow(
          'Product not found in PrestaShop'
        );
        expect(mockOpenLinkerModuleClient.importOrder).not.toHaveBeenCalled();
      });

      it('creates no guest customer when a line cannot be resolved', async () => {
        // Reaching the provisioner hashes the buyer email, which needs a salt.
        const originalSalt = process.env.OL_PII_HASH_SALT;
        process.env.OL_PII_HASH_SALT = 'test-salt-for-hashing';
        try {
          arrangeMappings({});
          mockCustomerProjectionRepository.findById = jest.fn().mockResolvedValue({
            id: 'internal-customer-123',
            normalizedEmail: 'buyer@example.com',
          });
          mockCustomerProvisioner.resolveOrCreateGuestCustomer.mockResolvedValue('77');

          await expect(adapter.createOrder(singleLineOrder())).rejects.toThrow(
            'Product not found in PrestaShop'
          );
          expect(mockCustomerProvisioner.resolveOrCreateGuestCustomer).not.toHaveBeenCalled();
        } finally {
          if (originalSalt === undefined) delete process.env.OL_PII_HASH_SALT;
          else process.env.OL_PII_HASH_SALT = originalSalt;
        }
      });
    });

    it('should handle order creation API error', async () => {
      const order = createTestOrder();
      const externalCustomerId = '42';
      const externalProductId1 = '100';
      const externalProductId2 = '200';
      const externalVariantId = '300';

      mockIdentifierMapping.getExternalIds = jest
        .fn()
        .mockImplementation((entityType, internalId) => {
          if (entityType === 'Customer' && internalId === 'internal-customer-123') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalCustomerId,
                entityType: 'Customer',
              },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-456') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalProductId1,
                entityType: 'Product',
              },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-789') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalProductId2,
                entityType: 'Product',
              },
            ]);
          }
          if (entityType === 'ProductVariant' && internalId === 'internal-variant-789') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalVariantId,
                entityType: 'Product',
              },
            ]);
          }
          return Promise.resolve([]);
        });

      // Mock cart + specific_prices to succeed; the order INSERT
      // (importOrder / validateOrder) fails.
      const createdCart = { id: '123' };
      mockHttpClient.createResource = jest.fn().mockImplementation((resource: string) => {
        if (resource === 'carts') {
          return Promise.resolve(createdCart);
        }
        if (resource === 'specific_prices') {
          return Promise.resolve({ id: 'sp_test' });
        }
        return Promise.reject(new Error(`Unexpected resource: ${resource}`));
      });
      // The OL module import fails — a plain Error is wrapped by the outer
      // catch into PrestashopApiException ("Failed to create PrestaShop order").
      mockOpenLinkerModuleClient.importOrder = jest
        .fn()
        .mockRejectedValue(new Error('Order creation failed'));

      await expect(adapter.createOrder(order)).rejects.toThrow(PrestashopApiException);
      await expect(adapter.createOrder(order)).rejects.toThrow('Failed to create PrestaShop order');
    });

    it('should keep the original module failure as the cause when wrapping an order create error (#3984)', async () => {
      const order = createTestOrder();
      const externalCustomerId = '42';
      const externalProductId1 = '100';
      const externalProductId2 = '200';
      const externalVariantId = '300';

      mockIdentifierMapping.getExternalIds = jest
        .fn()
        .mockImplementation((entityType, internalId) => {
          if (entityType === 'Customer' && internalId === 'internal-customer-123') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalCustomerId,
                entityType: 'Customer',
              },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-456') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalProductId1,
                entityType: 'Product',
              },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-789') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalProductId2,
                entityType: 'Product',
              },
            ]);
          }
          if (entityType === 'ProductVariant' && internalId === 'internal-variant-789') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalVariantId,
                entityType: 'Product',
              },
            ]);
          }
          return Promise.resolve([]);
        });

      // Mock cart + specific_prices to succeed; the order INSERT
      // (importOrder / validateOrder) fails.
      const createdCart = { id: '123' };
      mockHttpClient.createResource = jest.fn().mockImplementation((resource: string) => {
        if (resource === 'carts') {
          return Promise.resolve(createdCart);
        }
        if (resource === 'specific_prices') {
          return Promise.resolve({ id: 'sp_test' });
        }
        return Promise.reject(new Error(`Unexpected resource: ${resource}`));
      });
      // The OL module import fails — a plain Error is wrapped by the outer
      // catch into PrestashopApiException ("Failed to create PrestaShop order").
      mockOpenLinkerModuleClient.importOrder = jest
        .fn()
        .mockRejectedValue(new PrestashopOlModuleException(connection.id, 123, 429, 'http-429'));

      const error = await adapter.createOrder(order).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(PrestashopApiException);
      expect((error as Error).cause).toBeInstanceOf(PrestashopOlModuleException);
      expect(((error as Error).cause as PrestashopOlModuleException).status).toBe(429);
    });

    it('should use created order reference if order number not provided', async () => {
      const order = createTestOrder({ orderNumber: undefined });
      const externalCustomerId = '42';
      const externalProductId1 = '100';
      const externalProductId2 = '200';
      const externalVariantId = '300';

      mockIdentifierMapping.getExternalIds = jest
        .fn()
        .mockImplementation((entityType, internalId) => {
          if (entityType === 'Customer' && internalId === 'internal-customer-123') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalCustomerId,
                entityType: 'Customer',
              },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-456') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalProductId1,
                entityType: 'Product',
              },
            ]);
          }
          if (entityType === 'Product' && internalId === 'internal-product-789') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalProductId2,
                entityType: 'Product',
              },
            ]);
          }
          if (entityType === 'ProductVariant' && internalId === 'internal-variant-789') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalVariantId,
                entityType: 'Product',
              },
            ]);
          }
          return Promise.resolve([]);
        });

      const createdOrder: PrestashopOrder = {
        id: '999',
        reference: 'PS-ORDER-999',
      };
      setCreateResourceDispatch({ id: '999' }, createdOrder);
      mockIdentifierMapping.createMapping = jest.fn().mockResolvedValue(undefined);

      const result = await adapter.createOrder(order);

      expect(result.orderNumber).toBe('PS-ORDER-999');
      // #909: mapping write is owned by OrderSyncService, not the adapter.
      expect(mockIdentifierMapping.createMapping).not.toHaveBeenCalled();
    });

    describe('source-authoritative line pricing (#895)', () => {
      type CreateCall = [string, Record<string, unknown>];
      const createCalls = (): CreateCall[] =>
        (mockHttpClient.createResource as jest.Mock).mock.calls as CreateCall[];
      const specificPriceFor = (productId: string): Record<string, unknown> | undefined =>
        createCalls()
          .filter((c) => c[0] === 'specific_prices')
          .find((c) => c[1].id_product === productId)?.[1];

      const resolveIds = (
        entityType: string,
        internalId: string
      ): Promise<Array<{ connectionId: string; externalId: string; entityType: string }>> => {
        const map: Record<string, Record<string, string>> = {
          Customer: { 'internal-customer-123': '42' },
          Product: { 'internal-product-456': '100', 'internal-product-789': '200' },
          ProductVariant: { 'internal-variant-789': '300' },
        };
        const externalId = map[entityType]?.[internalId];
        return Promise.resolve(
          externalId ? [{ connectionId: connection.id, externalId, entityType }] : []
        );
      };

      const arrange = (): void => {
        mockIdentifierMapping.getExternalIds = jest
          .fn()
          .mockImplementation((entityType: string, internalId: string) =>
            entityType === 'Order' ? Promise.resolve([]) : resolveIds(entityType, internalId)
          );
        setCreateResourceDispatch(
          { id: '123' },
          { id: '999', reference: 'TEST-ORDER-001' } as PrestashopOrder
        );
        mockIdentifierMapping.createMapping = jest.fn().mockResolvedValue(undefined);
      };

      it('pins each line net via cart-scoped specific_prices before POST /orders, then cleans up', async () => {
        arrange();
        (mockTaxRateResolver.resolveProductTaxRate as jest.Mock).mockResolvedValue({
          kind: 'resolved',
          rate: 0.23,
          matchedBy: 'catch-all',
        });

        await adapter.createOrder(
          createTestOrder({
            totals: {
              subtotal: 109.97,
              tax: 0,
              shipping: 5.0,
              total: 114.97,
              currency: 'EUR',
              taxTreatment: 'inclusive',
            },
          })
        );

        const calls = createCalls();
        expect(calls.filter((c) => c[0] === 'specific_prices')).toHaveLength(2);

        // Line 1: gross 29.99 → net 29.99 / 1.23.
        const line1 = specificPriceFor('100');
        expect(line1?.price).toBe((29.99 / 1.23).toFixed(6));
        expect(line1?.id_cart).toBe('123');
        expect(line1?.id_customer).toBe('42');
        expect(line1?.from_quantity).toBe(1);

        // specific_prices must be written BEFORE the order INSERT
        // (importOrder / validateOrder). Compare global invocation order:
        // the last specific_prices createResource call must precede importOrder.
        const lastSpecificOrder = (mockHttpClient.createResource as jest.Mock).mock.invocationCallOrder
          .filter((_v, i) => createCalls()[i][0] === 'specific_prices')
          .at(-1) as number;
        const importOrderInvocation = (mockOpenLinkerModuleClient.importOrder as jest.Mock).mock
          .invocationCallOrder[0];
        expect(lastSpecificOrder).toBeLessThan(importOrderInvocation);

        // Pins are cleaned up after the order is created.
        expect(mockHttpClient.deleteResource).toHaveBeenCalledWith('specific_prices', 'sp_test');
      });

      it('pins one quantity-weighted price for a gift of a product the buyer also paid for', async () => {
        arrange();
        (mockTaxRateResolver.resolveProductTaxRate as jest.Mock).mockResolvedValue({
          kind: 'resolved',
          rate: 0.23,
          matchedBy: 'catch-all',
        });

        await adapter.createOrder(
          createTestOrder({
            items: [
              { id: 'paid', productId: 'internal-product-789', quantity: 1, price: 49.99, sku: 'P' },
              {
                id: 'gift',
                productId: 'internal-product-789',
                quantity: 1,
                price: 0,
                sku: 'P',
                gift: { source: 'cart-rule', ruleRef: '1' },
              },
            ],
            totals: {
              subtotal: 49.99,
              tax: 0,
              shipping: 5.0,
              total: 54.99,
              currency: 'EUR',
              taxTreatment: 'inclusive',
            },
          })
        );

        const pins = createCalls().filter((c) => c[0] === 'specific_prices');
        // One cart row, one pin: gross 49.99 over 2 units, so no unit is pinned at 0.
        expect(pins).toHaveLength(1);
        expect(pins[0][1].price).toBe((49.99 / 2 / 1.23).toFixed(6));
      });

      // #2597: a module that advertises `line_prices` pins the whole set inside
      // the order-import request, so the two Webservice calls per line go away.
      describe('module-side line pinning (#2597)', () => {
        const grossOrderForModule = (): OrderCreate =>
          createTestOrder({
            totals: {
              subtotal: 109.97,
              tax: 0,
              shipping: 5.0,
              total: 114.97,
              currency: 'EUR',
              taxTreatment: 'inclusive',
            },
          });

        beforeEach(() => {
          arrange();
          (mockTaxRateResolver.resolveProductTaxRate as jest.Mock).mockResolvedValue({
            kind: 'resolved',
            rate: 0.23,
            matchedBy: 'catch-all',
          });
          (mockOpenLinkerModuleClient.supportsLinePrices as jest.Mock).mockReturnValue(true);
        });

        it('sends the pins on importOrder and writes no specific_prices at all', async () => {
          await adapter.createOrder(grossOrderForModule());

          expect(createCalls().map((c) => c[0])).not.toContain('specific_prices');
          expect(mockHttpClient.deleteResource).not.toHaveBeenCalledWith(
            'specific_prices',
            expect.anything()
          );

          const [input] = (mockOpenLinkerModuleClient.importOrder as jest.Mock).mock.calls[0] as [
            { linePrices?: Array<{ idProduct: number; price: string }> },
          ];
          expect(input.linePrices).toHaveLength(2);
          // Same net price the Webservice path pins, to the same six decimals.
          expect(input.linePrices?.[0]?.price).toBe((29.99 / 1.23).toFixed(6));
          expect(input.linePrices?.[0]?.idProduct).toBe(100);
        });

        it('falls back to the Webservice path when the module has not advertised the field', async () => {
          (mockOpenLinkerModuleClient.supportsLinePrices as jest.Mock).mockReturnValue(false);

          await adapter.createOrder(grossOrderForModule());

          expect(createCalls().filter((c) => c[0] === 'specific_prices')).toHaveLength(2);
          const [input] = (mockOpenLinkerModuleClient.importOrder as jest.Mock).mock.calls[0] as [
            { linePrices?: unknown },
          ];
          expect(input.linePrices).toBeUndefined();
        });
      });

      it('pins the price as-is (no tax conversion) when the source reports net prices', async () => {
        arrange();

        await adapter.createOrder(
          createTestOrder({
            totals: {
              subtotal: 109.97,
              tax: 0,
              shipping: 5.0,
              // A net-priced source states what the buyer paid for shipping
              // separately; the OL Dynamic carrier's sidecar needs it (ADR-077).
              shippingGross: 6.15,
              total: 114.97,
              currency: 'EUR',
              taxTreatment: 'exclusive',
            },
          })
        );

        // Net source → no rate lookup, price pinned verbatim.
        expect(mockTaxRateResolver.resolveProductTaxRate).not.toHaveBeenCalled();
        expect(specificPriceFor('100')?.price).toBe((29.99).toFixed(6));
      });

      it('fails loudly (does not create the order) when a line price cannot be pinned', async () => {
        arrange();
        // PS rejects the specific_price write → must abort before POST /orders
        // rather than silently create a catalog-priced order (ADR-014 invariant).
        mockHttpClient.createResource = jest.fn().mockImplementation((resource: string) => {
          if (resource === 'specific_prices') {
            return Promise.reject(new Error('PS rejected specific_price'));
          }
          if (resource === 'orders') {
            return Promise.resolve({ id: '999', reference: 'TEST-ORDER-001' } as PrestashopOrder);
          }
          return Promise.resolve({ id: '123' });
        });

        await expect(
          adapter.createOrder(
            createTestOrder({
              totals: {
                subtotal: 109.97,
                tax: 0,
                shipping: 5.0,
                total: 114.97,
                currency: 'EUR',
                taxTreatment: 'inclusive',
              },
            })
          )
        ).rejects.toThrow(/pin source-authoritative price/);

        // The order POST must NOT have happened.
        expect(createCalls().map((c) => c[0])).not.toContain('orders');
      });

      // #2052 — an unknown tax rate used to pin `net = gross`; PrestaShop then
      // added its own VAT and the created order cost more than the buyer paid.
      const grossOrder = (): OrderCreate =>
        createTestOrder({
          totals: {
            subtotal: 109.97,
            tax: 0,
            shipping: 5.0,
            total: 114.97,
            currency: 'PLN',
            taxTreatment: 'inclusive',
          },
        });

      it('refuses to create the order when the tax rate is unknown for configuration reasons', async () => {
        arrange();
        (mockTaxRateResolver.resolveProductTaxRate as jest.Mock).mockResolvedValue({
          kind: 'unknown',
          reason: 'configuration',
          evidence: 'tax rule 7 in group 2 carries no rate',
        });

        await expect(adapter.createOrder(grossOrder())).rejects.toThrow(
          PrestashopTaxRateUnknownException
        );

        // Neither a pin nor the order itself may have been written.
        expect(createCalls().map((c) => c[0])).not.toContain('specific_prices');
        expect(mockOpenLinkerModuleClient.importOrder).not.toHaveBeenCalled();
      });

      // The message is interface copy: `OrderSyncService` stores it verbatim in
      // `syncStatus[].error`, and the tightest surface that renders it is the
      // orders-list Status sub-line, CSS-clipped to ~40 characters. The product
      // identity therefore has to lead the sentence — an operator triaging the
      // list needs to know WHICH product before knowing what is wrong with it.
      it('identifies the product within the ~40 characters the orders list renders', async () => {
        arrange();
        (mockTaxRateResolver.resolveProductTaxRate as jest.Mock).mockResolvedValue({
          kind: 'unknown',
          reason: 'configuration',
          evidence: 'tax rule 7 in group 2 carries no rate',
        });

        const error = await adapter.createOrder(grossOrder()).then(
          () => null,
          (e: unknown) => e as Error
        );

        expect(error?.message).toBe(
          'PrestaShop product #100 (PROD-001-VAR-001): tax rate unknown - tax rule 7 in group 2 ' +
            'carries no rate. Refusing to pin PLN 29.99 gross as net; no order was created. ' +
            'Fix the tax configuration in PrestaShop, then retry.'
        );
        // Both identifiers that lead to the record in PrestaShop's admin — the
        // product number and the SKU — survive the tightest clip.
        expect(error?.message.slice(0, 40)).toBe('PrestaShop product #100 (PROD-001-VAR-00');
      });

      it('reports a transport unknown as a retryable API error naming the failed read', async () => {
        arrange();
        (mockTaxRateResolver.resolveProductTaxRate as jest.Mock).mockResolvedValue({
          kind: 'unknown',
          reason: 'transport',
          evidence: 'GET products/100 returned 503',
          statusCode: 503,
        });

        const error = await adapter.createOrder(grossOrder()).then(
          () => null,
          (e: unknown) => e as Error
        );

        // Class carries the retry decision: an API exception keeps its retries,
        // `PrestashopTaxRateUnknownException` does not.
        expect(error).toBeInstanceOf(PrestashopApiException);
        expect(error).not.toBeInstanceOf(PrestashopTaxRateUnknownException);
        expect(error?.message).toBe(
          'PrestaShop product #100 (PROD-001-VAR-001): tax rate could not be read - GET ' +
            'products/100 returned 503. No order was created. This is not retried automatically ' +
            '— use the destination Retry action on the order once the read succeeds.'
        );
        // The status the resolver saw is carried through, so anything that
        // classifies on it downstream (auth failure, rate limit) still can.
        expect((error as PrestashopApiException).statusCode).toBe(503);
        expect(mockOpenLinkerModuleClient.importOrder).not.toHaveBeenCalled();
      });

      // Since #2597 every line's price is resolved before any is written, so an
      // unknown on a later line leaves nothing behind to clean up.
      it('writes no pin at all when a later line has an unknown tax rate', async () => {
        arrange();
        (mockTaxRateResolver.resolveProductTaxRate as jest.Mock)
          .mockResolvedValueOnce({ kind: 'resolved', rate: 0.23, matchedBy: 'catch-all' })
          .mockResolvedValue({
            kind: 'unknown',
            reason: 'configuration',
            evidence: 'tax rule 7 in group 2 carries no rate',
          });

        await expect(adapter.createOrder(grossOrder())).rejects.toThrow(
          PrestashopTaxRateUnknownException
        );

        // No pin was written, so there is nothing to delete, and the order was
        // never submitted.
        expect(createCalls().map((c) => c[0])).not.toContain('specific_prices');
        expect(mockHttpClient.deleteResource).not.toHaveBeenCalledWith(
          'specific_prices',
          expect.anything()
        );
        expect(mockOpenLinkerModuleClient.importOrder).not.toHaveBeenCalled();
      });

      // Regression guard for the deliberate non-change: a product PrestaShop
      // genuinely reports as untaxed ("No tax") must price exactly as before.
      it('prices a genuinely tax-exempt product (resolved 0) exactly as before', async () => {
        arrange();
        (mockTaxRateResolver.resolveProductTaxRate as jest.Mock).mockResolvedValue({
          kind: 'resolved',
          rate: 0,
          matchedBy: 'no-tax-group',
        });

        await adapter.createOrder(grossOrder());

        // rate 0 → net == gross, and the order is created normally.
        expect(specificPriceFor('100')?.price).toBe((29.99).toFixed(6));
        expect(mockOpenLinkerModuleClient.importOrder).toHaveBeenCalled();
      });
    });

    // #2139 - the destination currency used to be guessed: the adapter
    // substituted 'EUR' for a missing code and the resolver returned a
    // hardcoded id 1 for anything it could not resolve, so the order was booked
    // with the buyer's amounts under the wrong denomination and the sync still
    // reported success.
    describe('destination currency refusal (#2139)', () => {
      const arrangeIds = (): void => {
        mockIdentifierMapping.getExternalIds = jest
          .fn()
          .mockImplementation((entityType: string, internalId: string) => {
            const map: Record<string, Record<string, string>> = {
              Customer: { 'internal-customer-123': '42' },
              Product: { 'internal-product-456': '100', 'internal-product-789': '200' },
              ProductVariant: { 'internal-variant-789': '300' },
            };
            const externalId = map[entityType]?.[internalId];
            return Promise.resolve(
              externalId ? [{ connectionId: connection.id, externalId, entityType }] : []
            );
          });
        setCreateResourceDispatch({ id: '123' }, {
          id: '999',
          reference: 'TEST-ORDER-001',
        } as PrestashopOrder);
      };

      const orderWithCurrency = (currency: string): OrderCreate =>
        createTestOrder({
          totals: { subtotal: 109.97, tax: 10.0, shipping: 5.0, total: 124.97, currency },
        });

      it('refuses an order carrying no currency instead of substituting EUR', async () => {
        arrangeIds();

        await expect(adapter.createOrder(orderWithCurrency(''))).rejects.toThrow(
          PrestashopCurrencyUnknownException
        );

        // The substituted 'EUR' is what made this silent: on a shop where EUR
        // happens to be active it resolved to a real-but-wrong id, so the
        // resolver's own guards were never reached.
        expect(mockCurrencyResolver.resolveCurrencyId).not.toHaveBeenCalled();
        expect(mockOpenLinkerModuleClient.importOrder).not.toHaveBeenCalled();
        // The guard is pure, so it sits ahead of guest-customer provisioning
        // (Step 1) and address provisioning (Step 3) - both of which create
        // real PrestaShop rows. A refusal must leave nothing behind.
        expect(mockHttpClient.createResource).not.toHaveBeenCalled();
      });

      it('refuses a whitespace-only currency the same way', async () => {
        arrangeIds();

        await expect(adapter.createOrder(orderWithCurrency('   '))).rejects.toThrow(
          PrestashopCurrencyUnknownException
        );
        expect(mockCurrencyResolver.resolveCurrencyId).not.toHaveBeenCalled();
      });

      it('leads the message with the order reference for the truncated operator surfaces', async () => {
        arrangeIds();

        const error = await adapter.createOrder(orderWithCurrency('')).then(
          () => null,
          (e: unknown) => e as Error
        );

        expect(error?.message.slice(0, 40)).toBe('Order TEST-ORDER-001: no currency - the ');
      });

      it('re-throws the resolver refusal unchanged so the operator message and class survive', async () => {
        arrangeIds();
        mockCurrencyResolver.resolveCurrencyId.mockRejectedValue(
          new PrestashopCurrencyUnknownException(
            'Currency EUR unknown in PrestaShop - the shop has no currency for that code.',
            'EUR',
            connection.id
          )
        );

        const error = await adapter.createOrder(orderWithCurrency('EUR')).then(
          () => null,
          (e: unknown) => e as Error
        );

        // Wrapping would prepend 35 characters and hide the class the retry
        // classifier keys on, turning a configuration gap back into retries.
        expect(error).toBeInstanceOf(PrestashopCurrencyUnknownException);
        expect(error?.message).toBe(
          'Currency EUR unknown in PrestaShop - the shop has no currency for that code.'
        );
        expect(mockOpenLinkerModuleClient.importOrder).not.toHaveBeenCalled();
      });

      it('keeps a failed currency READ a retryable API error, never the refusal class', async () => {
        arrangeIds();
        mockCurrencyResolver.resolveCurrencyId.mockRejectedValue(
          new PrestashopApiException('GET currencies returned 503', 503)
        );

        const error = await adapter.createOrder(orderWithCurrency('EUR')).then(
          () => null,
          (e: unknown) => e as Error
        );

        expect(error).toBeInstanceOf(PrestashopApiException);
        expect(error).not.toBeInstanceOf(PrestashopCurrencyUnknownException);
        expect((error as PrestashopApiException).statusCode).toBe(503);
      });
    });

    describe('synthetic-variant id coercion in pinLinePrices (#923)', () => {
      type CreateCall = [string, Record<string, unknown>];
      const createCalls = (): CreateCall[] =>
        (mockHttpClient.createResource as jest.Mock).mock.calls as CreateCall[];
      const specificPriceFor = (productId: string): Record<string, unknown> | undefined =>
        createCalls()
          .filter((c) => c[0] === 'specific_prices')
          .find((c) => c[1].id_product === productId)?.[1];

      // Resolve a single-line order whose one line carries `variantExternalId`
      // as the ProductVariant external id (Product → '100'). Drives the
      // `id_product_attribute` the pin path sends to PrestaShop.
      const arrangeSingleLine = (variantExternalId: string): void => {
        mockIdentifierMapping.getExternalIds = jest
          .fn()
          .mockImplementation((entityType: string, internalId: string) => {
            if (entityType === 'Order') return Promise.resolve([]);
            const map: Record<string, Record<string, string>> = {
              Customer: { 'internal-customer-123': '42' },
              Product: { 'internal-product-456': '100' },
              ProductVariant: { 'internal-variant-789': variantExternalId },
            };
            const externalId = map[entityType]?.[internalId];
            return Promise.resolve(
              externalId ? [{ connectionId: connection.id, externalId, entityType }] : []
            );
          });
        setCreateResourceDispatch(
          { id: '123' },
          { id: '999', reference: 'TEST-ORDER-001' } as PrestashopOrder
        );
        mockIdentifierMapping.createMapping = jest.fn().mockResolvedValue(undefined);
      };

      const singleLineOrder = (): OrderCreate =>
        createTestOrder({
          items: [
            {
              id: 'item-1',
              productId: 'internal-product-456',
              variantId: 'internal-variant-789',
              quantity: 1,
              price: 29.99,
              sku: 'PROD-001-VAR-001',
            },
          ],
          totals: {
            subtotal: 29.99,
            tax: 0,
            shipping: 5.0,
            total: 34.99,
            currency: 'EUR',
            taxTreatment: 'inclusive',
          },
        });

      it('should pin id_product_attribute=0 when the variant is a synthetic marker (product:<n>)', async () => {
        // Simple products map to a synthetic-variant marker, not a numeric
        // combination id. PrestaShop 400-rejects a non-numeric
        // id_product_attribute, so it must collapse to 0 ("no combination").
        arrangeSingleLine('product:25');

        await adapter.createOrder(singleLineOrder());

        expect(specificPriceFor('100')?.id_product_attribute).toBe(0);
      });

      it('should pin the numeric combination id when the variant maps to a real PS combination', async () => {
        arrangeSingleLine('300');

        await adapter.createOrder(singleLineOrder());

        expect(specificPriceFor('100')?.id_product_attribute).toBe(300);
      });

      it('should surface the upstream PrestaShop responseBody in the pin-failure error', async () => {
        // The real validation reason lives in PrestashopApiException.responseBody,
        // not message — the thrown error must carry it so the failure is
        // diagnosable (the original #923 symptom was an opaque "400" with no body).
        arrangeSingleLine('product:25');
        const psErrorBody =
          '<errors><error><message>Property SpecificPrice->id_product_attribute is not valid</message></error></errors>';
        mockHttpClient.createResource = jest.fn().mockImplementation((resource: string) => {
          if (resource === 'specific_prices') {
            return Promise.reject(
              new PrestashopApiException(
                'PrestaShop API error (400): /api/specific_prices',
                400,
                psErrorBody
              )
            );
          }
          return Promise.resolve({ id: '123' });
        });

        await expect(adapter.createOrder(singleLineOrder())).rejects.toThrow(
          /Property SpecificPrice->id_product_attribute is not valid/
        );
      });
    });


    it('should handle generic errors and wrap in PrestashopApiException', async () => {
      const order = createTestOrder();
      const externalCustomerId = '42';

      mockIdentifierMapping.getExternalIds = jest
        .fn()
        .mockImplementation((entityType, internalId) => {
          if (entityType === 'Customer' && internalId === 'internal-customer-123') {
            return Promise.resolve([
              {
                connectionId: connection.id,
                externalId: externalCustomerId,
                entityType: 'Customer',
              },
            ]);
          }
          // Simulate error during product ID resolution
          throw new Error('Database connection failed');
        });

      await expect(adapter.createOrder(order)).rejects.toThrow(PrestashopApiException);
      await expect(adapter.createOrder(order)).rejects.toThrow('Failed to create PrestaShop order');
    });

    describe('validateOrder import path (ADR-016 / #905)', () => {
      // Wires customer/product/variant id resolution for a clean create path.
      // `orderExternalIds` overrides the Step-0 'Order' lookup so a test can
      // exercise the identifier-mapping idempotency guard.
      const wireResolution = (
        orderExternalIds: Array<{ connectionId: string; externalId: string; entityType: string }> = []
      ): void => {
        mockIdentifierMapping.getExternalIds = jest
          .fn()
          .mockImplementation((entityType: string, internalId: string) => {
            if (entityType === 'Order') return Promise.resolve(orderExternalIds);
            if (entityType === 'Customer' && internalId === 'internal-customer-123') {
              return Promise.resolve([
                { connectionId: connection.id, externalId: '42', entityType: 'Customer' },
              ]);
            }
            if (entityType === 'Product' && internalId === 'internal-product-456') {
              return Promise.resolve([
                { connectionId: connection.id, externalId: '100', entityType: 'Product' },
              ]);
            }
            if (entityType === 'Product' && internalId === 'internal-product-789') {
              return Promise.resolve([
                { connectionId: connection.id, externalId: '200', entityType: 'Product' },
              ]);
            }
            if (entityType === 'ProductVariant' && internalId === 'internal-variant-789') {
              return Promise.resolve([
                { connectionId: connection.id, externalId: '300', entityType: 'ProductVariant' },
              ]);
            }
            return Promise.resolve([]);
          });
        mockIdentifierMapping.createMapping = jest.fn().mockResolvedValue(undefined);
      };

      it('should call importOrder with the resolved cart id, mapped order-state, authoritative total and reference', async () => {
        const order = createTestOrder();
        wireResolution();
        setCreateResourceDispatch({ id: '123' }, {
          id: '999',
          reference: order.orderNumber,
        } as PrestashopOrder);

        await adapter.createOrder(order);

        expect(mockOpenLinkerModuleClient.importOrder).toHaveBeenCalledWith({
          idCart: 123,
          idOrderState: IMPORT_ORDER_STATE_ID,
          amountPaid: order.totals.total,
          paymentMethod: 'Check payment',
          orderReference: derivePrestashopOrderReference(order.orderNumber as string),
        });
      });

      it('should reuse an existing PrestaShop order found by reference without calling importOrder', async () => {
        // No Step-0 mapping (orderExternalIds empty) but orderNumber is set, so
        // the reference dedup net fires: listResources('orders', …) returns a
        // pre-existing row and importOrder must be skipped.
        const order = createTestOrder();
        wireResolution();
        setCreateResourceDispatch({ id: '123' }, {
          id: '999',
          reference: order.orderNumber,
        } as PrestashopOrder);
        mockHttpClient.listResources = jest
          .fn()
          .mockImplementation((resource: string, params?: { custom?: Record<string, unknown> }) => {
            if (resource === 'carriers' && params?.custom?.external_module_name === 'openlinker') {
              return Promise.resolve([{ id: OL_DYNAMIC_CARRIER_ID, active: '1', deleted: '0' }]);
            }
            if (resource === 'orders') {
              return Promise.resolve([{ id: '777', reference: 'TEST-ORDER-001' }]);
            }
            return Promise.resolve([]);
          });

        const result = await adapter.createOrder(order);

        expect(mockOpenLinkerModuleClient.importOrder).not.toHaveBeenCalled();
        // #909: the reused order's destination-native id (777) is returned; the
        // external↔internal mapping write is OrderSyncService's, not the adapter's.
        expect(result.orderId).toBe('777');
        expect(result.orderNumber).toBe('TEST-ORDER-001');
        expect(mockIdentifierMapping.createMapping).not.toHaveBeenCalled();
      });

      it('should propagate an importOrder failure as PrestashopApiException', async () => {
        const order = createTestOrder();
        wireResolution();
        setCreateResourceDispatch({ id: '123' }, {
          id: '999',
          reference: order.orderNumber,
        } as PrestashopOrder);
        mockOpenLinkerModuleClient.importOrder = jest
          .fn()
          .mockRejectedValueOnce(new Error('boom'));

        await expect(adapter.createOrder(order)).rejects.toThrow(PrestashopApiException);
      });

      describe('ambiguous importOrder failure recovery (#3469 IMPORTANT-1 review)', () => {
        it('recovers the order by reference when importOrder fails with an ambiguous 5xx', async () => {
          const order = createTestOrder();
          wireResolution();
          setCreateResourceDispatch({ id: '123' }, {
            id: '999',
            reference: order.orderNumber,
          } as PrestashopOrder);
          mockOpenLinkerModuleClient.importOrder = jest
            .fn()
            .mockRejectedValueOnce(new PrestashopOlModuleException('conn-1', 123, 502, 'http-502'));
          // The pre-cart-creation lookup (#3473) finds nothing — this is the
          // FIRST time the order actually gets created — but the recovery
          // lookup fired from inside the catch block DOES find it, because
          // PrestaShop committed the order despite the ambiguous response.
          let ordersLookupCalls = 0;
          mockHttpClient.listResources = jest
            .fn()
            .mockImplementation((resource: string, params?: { custom?: Record<string, unknown> }) => {
              if (resource === 'carriers' && params?.custom?.external_module_name === 'openlinker') {
                return Promise.resolve([{ id: OL_DYNAMIC_CARRIER_ID, active: '1', deleted: '0' }]);
              }
              if (resource === 'orders') {
                ordersLookupCalls += 1;
                if (ordersLookupCalls === 1) {
                  return Promise.resolve([]); // pre-cart-creation lookup: nothing yet
                }
                return Promise.resolve([{ id: '555', reference: 'TEST-ORDER-001' }]); // post-failure recovery
              }
              return Promise.resolve([]);
            });

          const result = await adapter.createOrder(order);

          expect(result.orderId).toBe('555');
          expect(ordersLookupCalls).toBe(2);
        });

        it('throws PrestashopAmbiguousWriteException when importOrder fails ambiguously and recovery finds nothing', async () => {
          const order = createTestOrder();
          wireResolution();
          setCreateResourceDispatch({ id: '123' }, {
            id: '999',
            reference: order.orderNumber,
          } as PrestashopOrder);
          mockOpenLinkerModuleClient.importOrder = jest
            .fn()
            .mockRejectedValueOnce(new PrestashopOlModuleException('conn-1', 123, 0, 'network: ECONNRESET'));
          // listResources('orders', …) defaults to [] in the harness — every
          // recovery attempt (pre-cart-creation AND post-failure) finds nothing.

          const error = await adapter.createOrder(order).then(
            () => null,
            (e: unknown) => e,
          );

          expect(error).toBeInstanceOf(PrestashopAmbiguousWriteException);
        });

        it('does NOT attempt recovery for a deterministic (non-ambiguous) importOrder refusal', async () => {
          const order = createTestOrder();
          wireResolution();
          setCreateResourceDispatch({ id: '123' }, {
            id: '999',
            reference: order.orderNumber,
          } as PrestashopOrder);
          mockOpenLinkerModuleClient.importOrder = jest
            .fn()
            .mockRejectedValueOnce(
              new PrestashopOlModuleException('conn-1', 123, 400, 'invalid-signature'),
            );
          const listResourcesSpy = jest.fn().mockImplementation(
            (resource: string, params?: { custom?: Record<string, unknown> }) => {
              if (resource === 'carriers' && params?.custom?.external_module_name === 'openlinker') {
                return Promise.resolve([{ id: OL_DYNAMIC_CARRIER_ID, active: '1', deleted: '0' }]);
              }
              return Promise.resolve([]);
            },
          );
          mockHttpClient.listResources = listResourcesSpy;

          const error = await adapter.createOrder(order).then(
            () => null,
            (e: unknown) => e,
          );

          expect(error).toBeInstanceOf(PrestashopApiException);
          expect(error).not.toBeInstanceOf(PrestashopAmbiguousWriteException);
          // Exactly one 'orders' lookup — the pre-cart-creation one (#3473) —
          // never a second, since a deterministic refusal needs no recovery.
          const ordersLookups = listResourcesSpy.mock.calls.filter(([r]) => r === 'orders');
          expect(ordersLookups.length).toBe(1);
        });
      });

      it('should handle alreadyExisted=true from importOrder', async () => {
        const order = createTestOrder();
        wireResolution();
        setCreateResourceDispatch({ id: '123' }, {
          id: '999',
          reference: order.orderNumber,
        } as PrestashopOrder);
        mockOpenLinkerModuleClient.importOrder = jest
          .fn()
          .mockResolvedValue({ idOrder: 555, reference: 'R-555', alreadyExisted: true });

        const result = await adapter.createOrder(order);

        // #909: external id 555 is returned; no adapter-side mapping write.
        expect(result.orderId).toBe('555');
        expect(result.orderNumber).toBe('R-555');
        expect(mockIdentifierMapping.createMapping).not.toHaveBeenCalled();
      });

      it('should warn on order-total reconciliation drift', async () => {
        // subtotal(100) + shipping(5) = 105 ≠ total(90) → drift > 0.01.
        const order = createTestOrder({
          totals: { subtotal: 100, tax: 0, shipping: 5, total: 90, currency: 'EUR' },
        });
        wireResolution();
        setCreateResourceDispatch({ id: '123' }, {
          id: '999',
          reference: order.orderNumber,
        } as PrestashopOrder);
        const warnSpy = jest
          .spyOn((adapter as unknown as { logger: { warn: jest.Mock } }).logger, 'warn')
          .mockImplementation(() => undefined);

        await adapter.createOrder(order);

        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining('reconciliation drift')
        );
        warnSpy.mockRestore();
      });

      it("should warn when orderNumber is absent (dedup net disabled) and still import with empty reference", async () => {
        const order = createTestOrder({ orderNumber: undefined });
        wireResolution();
        setCreateResourceDispatch({ id: '123' }, {
          id: '999',
          reference: 'PS-ORDER-999',
        } as PrestashopOrder);
        const warnSpy = jest
          .spyOn((adapter as unknown as { logger: { warn: jest.Mock } }).logger, 'warn')
          .mockImplementation(() => undefined);

        await adapter.createOrder(order);

        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining('reference-based duplicate recovery is unavailable')
        );
        expect(mockOpenLinkerModuleClient.importOrder).toHaveBeenCalledWith(
          expect.objectContaining({ orderReference: '' })
        );
        warnSpy.mockRestore();
      });
    });
  });
});
