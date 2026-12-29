/**
 * PrestaShop OpenLinker Module Client Tests
 *
 * Unit tests for PrestashopOpenLinkerModuleClient — HMAC signing, URL
 * construction, header shape, and error mapping. Mocks `fetch` globally
 * (matches the existing PrestashopWebserviceClient spec pattern in this
 * package) and the WebhookSecretProviderPort.
 *
 * @module libs/integrations/prestashop/src/infrastructure/http/__tests__
 */
import { createHmac } from 'crypto';

import type { WebhookSecretProviderPort } from '@openlinker/core/integrations';

import { RateLimitAbortedError } from '@openlinker/shared/rate-limit';
import { PrestashopOpenLinkerModuleClient } from '../prestashop-openlinker-module.client';
import { PrestashopOlModuleException } from '../../../domain/exceptions/prestashop-ol-module.exception';

// Mock fetch globally — matches existing PrestashopWebserviceClient spec.
global.fetch = jest.fn();

describe('PrestashopOpenLinkerModuleClient', () => {
  const connectionId = 'conn-uuid-1';
  const baseUrl = 'https://shop.example.com';
  const secret = 'shared-test-secret';
  const idCart = 42;

  let client: PrestashopOpenLinkerModuleClient;
  let secretProvider: jest.Mocked<WebhookSecretProviderPort>;

  beforeEach(() => {
    secretProvider = {
      getSecret: jest.fn().mockResolvedValue(secret),
      has: jest.fn().mockResolvedValue(true),
      invalidate: jest.fn(),
    };
    client = new PrestashopOpenLinkerModuleClient(connectionId, baseUrl, secretProvider);
    jest.clearAllMocks();
  });

  describe('writeCartShipping', () => {
    it('should POST to the cartshipping module endpoint with the documented body shape', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(JSON.stringify({ ok: true, id_cart: idCart })),
      });

      // Act
      await client.writeCartShipping({
        idCart,
        amountTaxExcl: 12.2,
        amountTaxIncl: 15.0,
        source: 'allegro:order:abc',
      });

      // Assert
      expect(global.fetch).toHaveBeenCalledTimes(1);
      const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        'https://shop.example.com/index.php?fc=module&module=openlinker&controller=cartshipping'
      );
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({
        id_cart: idCart,
        amount_tax_excl: 12.2,
        amount_tax_incl: 15.0,
        source: 'allegro:order:abc',
      });
    });

    it('should sign the request with HMAC-SHA256 over timestamp + "." + body', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(JSON.stringify({ ok: true, id_cart: idCart })),
      });

      // Act
      await client.writeCartShipping({
        idCart,
        amountTaxExcl: 12.2,
        amountTaxIncl: 15.0,
      });

      // Assert — recompute the expected signature from the captured body + timestamp
      const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      const timestamp = headers['X-OpenLinker-Timestamp'];
      const body = init.body as string;
      const expectedHex = createHmac('sha256', secret)
        .update(timestamp + '.' + body)
        .digest('hex');
      expect(headers['X-OpenLinker-Signature']).toBe('sha256=' + expectedHex);
      expect(headers['X-OpenLinker-Signature']).toMatch(/^sha256=[0-9a-f]{64}$/);
      expect(secretProvider.getSecret).toHaveBeenCalledWith('prestashop', connectionId);
    });

    it('should serialize source as null when omitted', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(JSON.stringify({ ok: true, id_cart: idCart })),
      });

      // Act
      await client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 });

      // Assert
      const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
      const parsedBody = JSON.parse(init.body as string) as { source: unknown };
      expect(parsedBody.source).toBeNull();
    });

    it('should throw PrestashopOlModuleException when the module returns 401', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 401,
        text: jest.fn().mockResolvedValue(JSON.stringify({ ok: false, error: 'invalid-signature' })),
      });

      // Act & Assert
      await expect(
        client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 })
      ).rejects.toMatchObject({
        name: 'PrestashopOlModuleException',
        connectionId,
        idCart,
        status: 401,
        reason: 'invalid-signature',
      });
    });

    it('should throw PrestashopOlModuleException when the module returns 500', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 500,
        text: jest.fn().mockResolvedValue(JSON.stringify({ ok: false, error: 'persist-failed' })),
      });

      // Act & Assert
      await expect(
        client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 })
      ).rejects.toBeInstanceOf(PrestashopOlModuleException);
    });

    it('should resolve cleanly on 2xx response', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(JSON.stringify({ ok: true, id_cart: idCart })),
      });

      // Act & Assert — should not throw
      await expect(
        client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 })
      ).resolves.toBeUndefined();
    });

    it('should pass a rate-limit wait error through unchanged when the call never left the queue', async () => {
      const notSent = new RateLimitAbortedError();
      (global.fetch as jest.Mock).mockRejectedValue(notSent);

      await expect(
        client.writeCartShipping({
          idCart,
          amountTaxExcl: 12.2,
          amountTaxIncl: 15.0,
          source: 'allegro:order:abc',
        })
      ).rejects.toBe(notSent);
    });

    it('should map a fetch network failure to PrestashopOlModuleException with status=0', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:443'));

      // Act & Assert
      await expect(
        client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 })
      ).rejects.toMatchObject({
        name: 'PrestashopOlModuleException',
        connectionId,
        idCart,
        status: 0,
      });
    });

    it('should reject an HTML body sent with status 200 (#2601)', async () => {
      // Arrange - a PrestaShop front controller that dies early answers the
      // shop error page with status 200, which used to read as a written row.
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue('<!DOCTYPE html><html><body>Error</body></html>'),
      });

      // Act & Assert
      await expect(
        client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 })
      ).rejects.toMatchObject({
        name: 'PrestashopOlModuleException',
        status: 200,
        reason: 'non-json-module-response',
      });
    });

    it.each([
      ['a UTF-8 BOM', '\uFEFF'],
      ['a PHP notice', 'Notice: Undefined index: foo in /var/www/x.php on line 9\n'],
      ['a PHP warning and blank lines', '\nWarning: something\n\n'],
    ])(
      'should accept a valid envelope preceded by %s (#2601 review, finding 1)',
      async (_label, prefix: string) => {
        // The write had in fact happened on such a response, so rejecting it
        // aborted an order create that used to succeed - a regression the
        // strict parse introduced rather than a fault it found.
        (global.fetch as jest.Mock).mockResolvedValue({
          status: 200,
          text: jest
            .fn()
            .mockResolvedValue(`${prefix}${JSON.stringify({ ok: true, id_cart: idCart })}`),
        });

        await expect(
          client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 })
        ).resolves.toBeUndefined();
      }
    );

    it.each([
      ['an empty body', ''],
      ['a JSON array', '[{"ok":true}]'],
      ['an HTML page carrying CSS braces', '<html><style>b{color:red}</style>oops</html>'],
    ])('should still reject %s at status 200', async (_label, body: string) => {
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(body),
      });

      await expect(
        client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 })
      ).rejects.toMatchObject({ reason: 'non-json-module-response' });
    });

    it('should reject when the body itself cannot be read', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockRejectedValue(new Error('stream closed')),
      });

      await expect(
        client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 })
      ).rejects.toMatchObject({ reason: 'non-json-module-response' });
    });

    it('should log a bounded snippet of the rejected body (#2601 review, finding 2)', async () => {
      // #2497 is about this class of fault being silent. The head of the body
      // is what names the cause, and a PS error page is a whole document, so
      // the log line has to be capped rather than carry it.
      const warn = jest.spyOn(
        (client as unknown as { logger: { warn: (message: string) => void } }).logger,
        'warn'
      );
      const page = `<!DOCTYPE html><html><body>Fatal error: allowed memory exhausted ${'x'.repeat(5000)}</body></html>`;
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(page),
      });

      await expect(
        client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 })
      ).rejects.toThrow(PrestashopOlModuleException);

      const logged = warn.mock.calls[0]?.[0] ?? '';
      expect(logged).toContain('Fatal error: allowed memory exhausted');
      expect(logged.length).toBeLessThan(1000);
      expect(logged).toContain('truncated');
    });

    it('should reject a JSON 200 whose envelope reports a failure', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(JSON.stringify({ ok: false, error: 'persist-failed' })),
      });

      // Act & Assert
      await expect(
        client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 })
      ).rejects.toMatchObject({ status: 200, reason: 'persist-failed' });
    });

    it('should report the status when a non-2xx carries no readable envelope', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 503,
        text: jest.fn().mockResolvedValue('<html>maintenance</html>'),
      });

      // Act & Assert
      await expect(
        client.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 })
      ).rejects.toMatchObject({ status: 503, reason: 'http-503' });
    });

    it('should normalize trailing slash on baseUrl', async () => {
      // Arrange
      const slashClient = new PrestashopOpenLinkerModuleClient(
        connectionId,
        'https://shop.example.com/',
        secretProvider
      );
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(JSON.stringify({ ok: true, id_cart: idCart })),
      });

      // Act
      await slashClient.writeCartShipping({ idCart, amountTaxExcl: 1, amountTaxIncl: 1 });

      // Assert
      const [url] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        'https://shop.example.com/index.php?fc=module&module=openlinker&controller=cartshipping'
      );
    });
  });

  describe('importOrder', () => {
    const input = {
      idCart,
      idOrderState: 2,
      amountPaid: 199.99,
      paymentMethod: 'Check payment',
      orderReference: 'OLREF01',
    };

    it('should send payment_module only when a module is given (#3988)', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(
          JSON.stringify({ ok: true, id_order: 77, reference: 'ABCDEFGHI', already_existed: false })
        ),
      });

      await client.importOrder({ ...input, paymentModule: 'ps_wirepayment' });
      await client.importOrder(input);

      const bodies = (
        (global.fetch as jest.Mock).mock.calls as Array<[string, RequestInit]>
      ).map(
        (c) => JSON.parse(c[1].body as string) as Record<string, unknown>
      );
      expect(bodies[0].payment_module).toBe('ps_wirepayment');
      expect(bodies[1]).not.toHaveProperty('payment_module');
    });

    it('should return the created order on a well-formed envelope', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(
          JSON.stringify({ ok: true, id_order: 77, reference: 'ABCDEFGHI', already_existed: false })
        ),
      });

      // Act
      const result = await client.importOrder(input);

      // Assert
      expect(result).toEqual({
        idOrder: 77,
        reference: 'ABCDEFGHI',
        alreadyExisted: false,
        features: [],
      });
    });

    it('should reject an HTML body sent with status 200 (#2601)', async () => {
      // Arrange - an inactive payment module made validateOrder die() with HTML.
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue('<html><body>This payment method is not available</body></html>'),
      });

      // Act & Assert
      await expect(client.importOrder(input)).rejects.toMatchObject({
        status: 200,
        reason: 'non-json-module-response',
      });
    });

    it('should surface the module error reason from a 422 envelope', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 422,
        text: jest
          .fn()
          .mockResolvedValue(JSON.stringify({ ok: false, error: 'payment-module-inactive' })),
      });

      // Act & Assert
      await expect(client.importOrder(input)).rejects.toMatchObject({
        status: 422,
        reason: 'payment-module-inactive',
      });
    });

    it('should not claim line-price support before a module has advertised it (#2597)', () => {
      // A build that predates the feature answers without `features`, so the
      // adapter must keep pinning over the Webservice.
      expect(client.supportsLinePrices()).toBe(false);
    });

    it('should learn line-price support from the module response (#2597)', async () => {
      // Arrange - own connection id, because support is remembered per shop.
      const scoped = new PrestashopOpenLinkerModuleClient(
        'conn-supports-line-prices',
        baseUrl,
        secretProvider
      );
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(
          JSON.stringify({
            ok: true,
            id_order: 77,
            reference: 'ABCDEFGHI',
            already_existed: false,
            features: ['line_prices'],
          })
        ),
      });

      // Act
      const result = await scoped.importOrder(input);

      // Assert
      expect(result.features).toEqual(['line_prices']);
      expect(scoped.supportsLinePrices()).toBe(true);
    });

    it('should forget line-price support when the module stops advertising it', async () => {
      // Arrange - a downgrade must not leave the adapter sending a field the
      // shop now ignores, which would price the order from the catalogue.
      const scoped = new PrestashopOpenLinkerModuleClient(
        'conn-downgraded',
        baseUrl,
        secretProvider
      );
      const envelope = (features?: string[]): Record<string, unknown> => ({
        ok: true,
        id_order: 77,
        reference: 'ABCDEFGHI',
        already_existed: false,
        ...(features ? { features } : {}),
      });
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          status: 200,
          text: jest.fn().mockResolvedValue(JSON.stringify(envelope(['line_prices']))),
        })
        .mockResolvedValueOnce({
          status: 200,
          text: jest.fn().mockResolvedValue(JSON.stringify(envelope())),
        });

      // Act
      await scoped.importOrder(input);
      const supportedBefore = scoped.supportsLinePrices();
      await scoped.importOrder(input);

      // Assert
      expect(supportedBefore).toBe(true);
      expect(scoped.supportsLinePrices()).toBe(false);
    });

    it('should learn line-price support from a failure envelope too (#2597)', async () => {
      // Arrange - the module advertises `features` on every envelope, so a
      // downgrade is caught by the next request of any kind rather than only by
      // the next created order.
      const scoped = new PrestashopOpenLinkerModuleClient(
        'conn-learns-from-failure',
        baseUrl,
        secretProvider
      );
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 400,
        text: jest.fn().mockResolvedValue(
          JSON.stringify({ ok: false, error: 'cart-empty', features: ['line_prices'] })
        ),
      });

      // Act
      await expect(scoped.importOrder(input)).rejects.toThrow(PrestashopOlModuleException);

      // Assert
      expect(scoped.supportsLinePrices()).toBe(true);
    });

    it('should log an error when an order is imported without the prices it was sent (#2597)', async () => {
      // Arrange - a downgrade between two orders: the shop accepts the order and
      // ignores the field, so the order is priced from the catalogue.
      const scoped = new PrestashopOpenLinkerModuleClient(
        'conn-silently-mispriced',
        baseUrl,
        secretProvider
      );
      const logError = jest
        .spyOn((scoped as unknown as { logger: { error: (m: string) => void } }).logger, 'error')
        .mockImplementation(() => undefined);
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(
          JSON.stringify({ ok: true, id_order: 91, reference: 'MISPRICED', already_existed: false })
        ),
      });

      // Act
      await scoped.importOrder({
        ...input,
        linePrices: [{ idProduct: 5, idProductAttribute: 0, price: '24.382114' }],
      });

      // Assert
      expect(logError).toHaveBeenCalledWith(expect.stringContaining('WITHOUT the line prices'));
      expect(logError).toHaveBeenCalledWith(expect.stringContaining('reference=MISPRICED'));
    });

    it('should not log a mispricing error when no line prices were sent (#2597)', async () => {
      const scoped = new PrestashopOpenLinkerModuleClient(
        'conn-no-line-prices',
        baseUrl,
        secretProvider
      );
      const logError = jest
        .spyOn((scoped as unknown as { logger: { error: (m: string) => void } }).logger, 'error')
        .mockImplementation(() => undefined);
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(
          JSON.stringify({ ok: true, id_order: 92, reference: 'PLAIN', already_existed: false })
        ),
      });

      // Act
      await scoped.importOrder(input);

      // Assert
      expect(logError).not.toHaveBeenCalled();
    });

    it('should send the line prices in the request body when supplied (#2597)', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(
          JSON.stringify({ ok: true, id_order: 77, reference: 'ABC', already_existed: false })
        ),
      });

      // Act
      await client.importOrder({
        ...input,
        linePrices: [{ idProduct: 3, idProductAttribute: 9, price: '12.345678' }],
      });

      // Assert
      const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
      expect(JSON.parse(String(init.body))).toMatchObject({
        line_prices: [{ id_product: 3, id_product_attribute: 9, price: '12.345678' }],
      });
    });

    it('should omit the line-prices field entirely when there is nothing to pin', async () => {
      // Arrange - an older module must see a byte-identical body to before.
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(
          JSON.stringify({ ok: true, id_order: 77, reference: 'ABC', already_existed: false })
        ),
      });

      // Act
      await client.importOrder({ ...input, linePrices: [] });

      // Assert
      const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
      expect(JSON.parse(String(init.body))).not.toHaveProperty('line_prices');
    });

    it('should reject a 200 envelope missing the order fields', async () => {
      // Arrange
      (global.fetch as jest.Mock).mockResolvedValue({
        status: 200,
        text: jest.fn().mockResolvedValue(JSON.stringify({ ok: true })),
      });

      // Act & Assert
      await expect(client.importOrder(input)).rejects.toMatchObject({
        reason: 'malformed-import-order-response',
      });
    });
  });
});
