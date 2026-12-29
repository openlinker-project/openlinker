/**
 * Erli Offer Manager Adapter — unit tests (#984, #985, #986, #988, #989)
 *
 * Mocks `IErliHttpClient` to verify: seller-keyed path build (validate+encode),
 * 202→'draft' create mapping (#989/#1063), sparse PATCH for field/quantity
 * updates, the safe 4xx→OfferCreateRejectedException mapping (no responseBody
 * leak), auth propagation, hostile-id rejection, imageUrl hygiene, the #985
 * Allegro category/parameter reuse, the #988 frozen-field exclusion, and the
 * #989 OfferStatusReader.getOfferStatus mapping (Erli status → neutral
 * OfferPublicationStatus; 404 → OfferNotFoundOnMarketplaceException).
 *
 * @module libs/integrations/erli/src/infrastructure/adapters/__tests__
 */
import {
  isAdapterSuppliedParametersReader,
  isCategoryBrowser,
  isCategoryParametersReader,
  isOfferReader,
  isOfferStatusReader,
  OfferCreateRejectedException,
  OfferNotFoundOnMarketplaceException,
  type CreateOfferCommand,
  type UpdateOfferFieldsCommand,
  type UpdateOfferQuantityCommand,
} from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';
import type { CachePort } from '@openlinker/shared';
import { ErliApiException } from '../../../domain/exceptions/erli-api.exception';
import { ErliAuthenticationException } from '../../../domain/exceptions/erli-authentication.exception';
import { ErliConfigException } from '../../../domain/exceptions/erli-config.exception';
import { ErliNetworkException } from '../../../domain/exceptions/erli-network.exception';
import { ERLI_ADAPTER_KEY } from '../../../erli.constants';
import type { AllegroCategoryCatalogClient } from '../../http/allegro-category-catalog-client';
import type { IErliHttpClient } from '../../http/erli-http-client.interface';
import {
  ErliOfferManagerAdapter,
  ERLI_FROZEN_STOCK_CACHE_TTL_SEC,
  ERLI_RESPONSIBLE_PRODUCERS_CACHE_TTL_SEC,
} from '../erli-offer-manager.adapter';

const VALID_ID = `ol_variant_${'a'.repeat(32)}`;

// Erli create requires name + images (#984 fail-closed): every command needs a
// title + one image by default. `overrides` is DEEP-merged so a per-test
// `overrides` extends the defaults instead of replacing them — pass an explicit
// `title: undefined` / `imageUrls: []` to exercise the fail-closed guards.
function createCmd(overrides: Partial<CreateOfferCommand> = {}): CreateOfferCommand {
  const { overrides: ov, ...rest } = overrides;
  return {
    internalVariantId: VALID_ID,
    connectionId: 'conn-1',
    price: { amount: 49.99, currency: 'PLN' },
    stock: 10,
    publishImmediately: true,
    ...rest,
    // Default to a resolved Allegro category so unrelated tests exercise the
    // common path; a missing one now falls back to shop categories / none (#1096).
    overrides: {
      title: 'Default Widget',
      imageUrls: ['https://cdn.example.com/default.jpg'],
      categoryId: '18654',
      ...ov,
    },
  };
}

describe('ErliOfferManagerAdapter', () => {
  let httpClient: jest.Mocked<IErliHttpClient>;
  let adapter: ErliOfferManagerAdapter;

  beforeEach(() => {
    httpClient = {
      // Default read: no frozen fields, so field-updates PATCH everything supplied.
      get: jest.fn().mockResolvedValue({ status: 200, data: { frozen: {} } }),
      post: jest.fn().mockResolvedValue({ status: 202, data: undefined }),
      patch: jest.fn().mockResolvedValue({ status: 202, data: undefined }),
      put: jest.fn().mockResolvedValue({ status: 202, data: undefined }),
    };
    adapter = new ErliOfferManagerAdapter('conn-1', ERLI_ADAPTER_KEY, httpClient, {
      period: 2,
      unit: 'day',
    });
  });

  describe('getBorrowedTaxonomy (#1045 — TaxonomyBorrower)', () => {
    it("declares 'allegro' as the borrowed owner taxonomy", () => {
      expect(adapter.getBorrowedTaxonomy()).toBe('allegro');
    });

    it("declares 'allegro' when no Allegro environment is configured", () => {
      const noEnv = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
      );

      expect(noEnv.getBorrowedTaxonomy()).toBe('allegro');
    });

    it("declares 'allegro' for a production Allegro environment", () => {
      const production = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        undefined,
        undefined,
        undefined,
        undefined,
        'production',
      );

      expect(production.getBorrowedTaxonomy()).toBe('allegro');
    });

    it("declares 'allegro:sandbox' for a sandbox Allegro environment (#2210)", () => {
      // An Allegro sandbox connection reports `'allegro:sandbox'` (#2063), so a
      // bare `'allegro'` here would name an owner nothing answers to and every
      // borrowed catalogue lookup would silently find nothing.
      const sandbox = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        undefined,
        undefined,
        undefined,
        undefined,
        'sandbox',
      );

      expect(sandbox.getBorrowedTaxonomy()).toBe('allegro:sandbox');
    });
  });

  describe('getDestinationCurrency (#3203)', () => {
    it('declares PLN, matching Erli\'s PLN-only, no-currency-field wire shape', () => {
      expect(adapter.getDestinationCurrency()).toBe('PLN');
    });
  });

  describe('Allegro category-catalog wiring (#1383, ADR-031)', () => {
    it('should NOT expose CategoryBrowser/CategoryParametersReader when constructed without a catalog client', () => {
      expect(isCategoryBrowser(adapter)).toBe(false);
      expect(isCategoryParametersReader(adapter)).toBe(false);
      expect(adapter.fetchCategories).toBeUndefined();
      expect(adapter.fetchCategoryParameters).toBeUndefined();
    });

    it('should expose CategoryBrowser/CategoryParametersReader when constructed with a catalog client', () => {
      const catalogClient = {
        fetchCategories: jest.fn().mockResolvedValue([{ id: '1', name: 'Cat', parentId: null, leaf: true }]),
        fetchCategoryParameters: jest.fn().mockResolvedValue([]),
      } as unknown as jest.Mocked<AllegroCategoryCatalogClient>;
      const wiredAdapter = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        { period: 2, unit: 'day' },
        undefined,
        catalogClient,
      );

      expect(isCategoryBrowser(wiredAdapter)).toBe(true);
      expect(isCategoryParametersReader(wiredAdapter)).toBe(true);
    });

    it('should delegate fetchCategories to the catalog client, forwarding parentId', async () => {
      const catalogClient = {
        fetchCategories: jest.fn().mockResolvedValue([{ id: '1', name: 'Cat', parentId: null, leaf: true }]),
        fetchCategoryParameters: jest.fn().mockResolvedValue([]),
      } as unknown as jest.Mocked<AllegroCategoryCatalogClient>;
      const wiredAdapter = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        undefined,
        undefined,
        catalogClient,
      );

      const result = await wiredAdapter.fetchCategories?.('parent-1');

      expect(catalogClient.fetchCategories).toHaveBeenCalledWith('parent-1');
      expect(result).toEqual([{ id: '1', name: 'Cat', parentId: null, leaf: true }]);
    });

    it('should delegate fetchCategoryParameters to the catalog client, adapting the {categoryId} input to a plain id', async () => {
      const catalogClient = {
        fetchCategories: jest.fn().mockResolvedValue([]),
        fetchCategoryParameters: jest.fn().mockResolvedValue([{ id: 'p1', name: 'Param', type: 'string', required: false, multiValue: false }]),
      } as unknown as jest.Mocked<AllegroCategoryCatalogClient>;
      const wiredAdapter = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        undefined,
        undefined,
        catalogClient,
      );

      const result = await wiredAdapter.fetchCategoryParameters?.({ categoryId: 'cat-1' });

      expect(catalogClient.fetchCategoryParameters).toHaveBeenCalledWith('cat-1');
      expect(result).toEqual([
        { id: 'p1', name: 'Param', type: 'string', required: false, multiValue: false },
      ]);
    });
  });

  describe('createOffer - the tax rate (#2249, gated by #2260 review)', () => {
    const withStrict = (value: string | undefined, run: () => Promise<void>) => async () => {
      const previous = process.env['OL_TAX_RATE_STRICT_ENABLED'];
      if (value === undefined) delete process.env['OL_TAX_RATE_STRICT_ENABLED'];
      else process.env['OL_TAX_RATE_STRICT_ENABLED'] = value;
      try {
        await run();
      } finally {
        if (previous === undefined) delete process.env['OL_TAX_RATE_STRICT_ENABLED'];
        else process.env['OL_TAX_RATE_STRICT_ENABLED'] = previous;
      }
    };

    it(
      'should publish with taxRate omitted when the switch is off - the default',
      withStrict(undefined, async () => {
        // Catalogue coverage is zero on deploy, so a refusal here would fail
        // every child of every bulk batch on day one. Erli's own
        // `buyableProblems.missingTaxRate` remains the signal instead.
        await adapter.createOffer(createCmd());

        const body = httpClient.post.mock.calls[0][1] as { taxRate?: string };
        expect(body.taxRate).toBeUndefined();
      }),
    );

    it(
      'should refuse a rate-less publish when the switch is on',
      withStrict('true', async () => {
        await expect(adapter.createOffer(createCmd())).rejects.toBeInstanceOf(
          OfferCreateRejectedException,
        );
        expect(httpClient.post).not.toHaveBeenCalled();
      }),
    );

    it(
      'should send the shop rate as the Erli enum value when one is known',
      withStrict(undefined, async () => {
        await adapter.createOffer(createCmd({ taxRate: '23' }));

        const body = httpClient.post.mock.calls[0][1] as { taxRate?: string };
        expect(body.taxRate).toBeDefined();
      }),
    );

    it(
      'should refuse a code Erli cannot express even with the switch off',
      withStrict(undefined, async () => {
        // Not gated: the shop DID state a rate and Erli's enum cannot carry it.
        // That is a conflict at any coverage level, not a coverage problem.
        await expect(adapter.createOffer(createCmd({ taxRate: 'oo' }))).rejects.toBeInstanceOf(
          OfferCreateRejectedException,
        );
        expect(httpClient.post).not.toHaveBeenCalled();
      }),
    );
  });

  describe('createOffer', () => {
    it("should submit to the seller-keyed product path and return status 'draft' on 202", async () => {
      const result = await adapter.createOffer(createCmd());

      expect(httpClient.post).toHaveBeenCalledTimes(1);
      const [path, , options] = httpClient.post.mock.calls[0];
      expect(path).toBe(`products/${VALID_ID}`);
      expect(options).toEqual({ idempotent: true });
      // 'draft' (not 'validating'): avoids the Allegro-tuned creation poll that
      // would falsely fail valid offers during Erli's ~20-min cache lag (#1063);
      // the steady-state erli-offer-status-sync reconciles publication instead.
      expect(result).toEqual({ externalOfferId: VALID_ID, status: 'draft' });
    });

    it('should map the basic command fields into the create body', async () => {
      await adapter.createOffer(
        createCmd({
          overrides: {
            categoryId: '18654',
            title: 'Widget',
            description: 'A nice widget',
            imageUrls: ['https://cdn.example.com/a.jpg'],
          },
          variantBarcode: '5901234123457',
        }),
      );

      const body = httpClient.post.mock.calls[0][1];
      // toMatchObject: this test covers basic-field mapping, not taxonomy
      // (externalCategories is asserted by the #985 reuse tests).
      expect(body).toMatchObject({
        price: 4999,
        stock: 10,
        images: [{ url: 'https://cdn.example.com/a.jpg' }],
        dispatchTime: { period: 2, unit: 'day' },
        name: 'Widget',
        description: 'A nice widget',
        ean: '5901234123457',
      });
    });

    it('should serialise price as integer minor units (grosze)', async () => {
      await adapter.createOffer(createCmd({ price: { amount: 19.99, currency: 'PLN' } }));
      const body = httpClient.post.mock.calls[0][1] as { price?: number };
      expect(body.price).toBe(1999);
    });

    it('should let a per-offer platformParams.dispatchTime override the connection default', async () => {
      await adapter.createOffer(
        createCmd({
          overrides: {
            categoryId: '18654',
            platformParams: { dispatchTime: { period: 5, unit: 'hour' } },
          },
        }),
      );
      const body = httpClient.post.mock.calls[0][1] as { dispatchTime?: unknown };
      expect(body.dispatchTime).toEqual({ period: 5, unit: 'hour' });
    });

    // Incomplete offer data fails closed as the NEUTRAL create-rejection, not as
    // a bare `ErliConfigException` (#1934/F6). Core classifies only
    // `OfferCreateRejectedException`; anything else is rethrown, leaving the
    // record `pending` and its batch permanently `running`. The rejection also
    // has to carry the reason, since that message is all the operator ever sees.
    it('should fail closed when no per-offer nor connection-default dispatch time is present', async () => {
      const noDefault = new ErliOfferManagerAdapter('conn-1', ERLI_ADAPTER_KEY, httpClient);
      await expect(noDefault.createOffer(createCmd())).rejects.toBeInstanceOf(
        OfferCreateRejectedException,
      );
      expect(httpClient.post).not.toHaveBeenCalled();
    });

    it('should fail closed (no HTTP call) when the title (name) is absent or blank', async () => {
      await expect(
        adapter.createOffer(createCmd({ overrides: { title: undefined } })),
      ).rejects.toBeInstanceOf(OfferCreateRejectedException);
      await expect(
        adapter.createOffer(createCmd({ overrides: { title: '   ' } })),
      ).rejects.toBeInstanceOf(OfferCreateRejectedException);
      expect(httpClient.post).not.toHaveBeenCalled();
    });

    it('should fail closed (no HTTP call) when no valid public image survives sanitisation', async () => {
      await expect(
        adapter.createOffer(createCmd({ overrides: { imageUrls: [] } })),
      ).rejects.toBeInstanceOf(OfferCreateRejectedException);
      // An only-unsafe set sanitises to empty → same fail-closed path.
      await expect(
        adapter.createOffer(createCmd({ overrides: { imageUrls: ['http://x/insecure.jpg'] } })),
      ).rejects.toBeInstanceOf(OfferCreateRejectedException);
      expect(httpClient.post).not.toHaveBeenCalled();
    });

    it('should carry a readable reason + terminal code on a fail-closed create', async () => {
      await expect(
        adapter.createOffer(createCmd({ overrides: { imageUrls: [] } })),
      ).rejects.toMatchObject({
        errors: [
          expect.objectContaining({
            code: 'ERLI_OFFER_DATA_INCOMPLETE',
            message: expect.stringContaining('image'),
          }),
        ],
      });
    });

    it('should fail closed (no HTTP call) on a non-finite price amount', async () => {
      await expect(
        adapter.createOffer(createCmd({ price: { amount: Number.NaN, currency: 'PLN' } })),
      ).rejects.toBeInstanceOf(OfferCreateRejectedException);
      expect(httpClient.post).not.toHaveBeenCalled();
    });

    it('should drop non-https / internal image URLs', async () => {
      await adapter.createOffer(
        createCmd({
          overrides: {
            categoryId: '18654',
            imageUrls: ['https://cdn.example.com/ok.jpg', 'http://x/insecure.jpg', 'https://169.254.169.254/meta'],
          },
        }),
      );
      const body = httpClient.post.mock.calls[0][1] as { images?: { url: string }[] };
      expect(body.images).toEqual([{ url: 'https://cdn.example.com/ok.jpg' }]);
    });

    it('should drop IPv6 loopback/ULA/link-local and 0.0.0.0 image URLs', async () => {
      await adapter.createOffer(
        createCmd({
          overrides: {
            imageUrls: [
              'https://cdn.example.com/ok.jpg',
              'https://[::1]/meta', // IPv6 loopback
              'https://[::]/meta', // IPv6 unspecified
              'https://[fc00::1]/meta', // IPv6 ULA (fc00::/7)
              'https://[fd12:3456::1]/meta', // IPv6 ULA (fd prefix)
              'https://[fe80::1]/meta', // IPv6 link-local (fe80::/10)
              'https://0.0.0.0/meta', // IPv4 unspecified
            ],
          },
        }),
      );
      const body = httpClient.post.mock.calls[0][1] as { images?: { url: string }[] };
      expect(body.images).toEqual([{ url: 'https://cdn.example.com/ok.jpg' }]);
    });

    it('should map a 4xx ErliApiException to OfferCreateRejectedException without leaking responseBody', async () => {
      httpClient.post.mockRejectedValue(
        new ErliApiException('rejected', 422, 'SECRET submitted payload echo', 'https://erli.pl/x'),
      );

      const error: unknown = await adapter.createOffer(createCmd()).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(OfferCreateRejectedException);
      const rejection = error as OfferCreateRejectedException;
      expect(rejection.adapterKey).toBe(ERLI_ADAPTER_KEY);
      expect(rejection.statusCode).toBe(422);
      const messages = rejection.errors.map((e) => e.message).join(' ');
      expect(messages).not.toContain('SECRET submitted payload echo');
    });

    it('should treat a 409 (already-exists) as an idempotent success, not a rejection', async () => {
      // POST /products/{id} is create-only and seller-keyed; a duplicate id 409s.
      // A retry / re-submit of an already-created offer must succeed idempotently.
      httpClient.post.mockRejectedValue(
        new ErliApiException('unique key duplication', 409, undefined, 'https://erli.pl/x'),
      );

      const result = await adapter.createOffer(createCmd());

      expect(result.status).toBe('draft');
      expect(result.externalOfferId).toBe(VALID_ID);
      // Flagged so the execution service records it as `reused`, not a fresh create.
      expect(result.alreadyExisted).toBe(true);
    });

    it('should propagate an authentication error (not wrap it)', async () => {
      httpClient.post.mockRejectedValueOnce(new ErliAuthenticationException('unauthorized', 401));
      await expect(adapter.createOffer(createCmd())).rejects.toBeInstanceOf(ErliAuthenticationException);
    });

    it('should reject a hostile internalVariantId before any HTTP call', async () => {
      await expect(
        adapter.createOffer(createCmd({ internalVariantId: 'ol_variant_../admin' })),
      ).rejects.toBeInstanceOf(ErliConfigException);
      expect(httpClient.post).not.toHaveBeenCalled();
    });

    describe('category & parameter reuse (#985)', () => {
      it('should map overrides.categoryId into a source:"allegro" breadcrumb entry', async () => {
        await adapter.createOffer(createCmd({ overrides: { categoryId: '18654' } }));

        const body = httpClient.post.mock.calls[0][1] as {
          externalCategories?: unknown;
        };
        expect(body.externalCategories).toEqual([
          { source: 'allegro', breadcrumb: [{ id: '18654' }] },
        ]);
      });

      it('should map a dictionary parameter (valuesIds → type:dictionary)', async () => {
        await adapter.createOffer(
          createCmd({
            parameters: [{ id: '11323', valuesIds: ['11323_1'], section: 'offer' }],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as { externalAttributes?: unknown };
        expect(body.externalAttributes).toEqual([
          { source: 'allegro', id: '11323', type: 'dictionary', values: [{ id: '11323_1' }] },
        ]);
      });

      it('should map a free-text parameter (values → type:string)', async () => {
        await adapter.createOffer(
          createCmd({
            parameters: [{ id: '224017', values: ['Acme'], section: 'product' }],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as { externalAttributes?: unknown };
        expect(body.externalAttributes).toEqual([
          { source: 'allegro', id: '224017', type: 'string', values: ['Acme'] },
        ]);
      });

      it('should merge offer-section and product-section params into one flat list', async () => {
        await adapter.createOffer(
          createCmd({
            parameters: [
              { id: '11323', valuesIds: ['11323_1'], section: 'offer' },
              { id: '224017', values: ['Acme'], section: 'product' },
            ],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as { externalAttributes?: unknown };
        expect(body.externalAttributes).toEqual([
          { source: 'allegro', id: '11323', type: 'dictionary', values: [{ id: '11323_1' }] },
          { source: 'allegro', id: '224017', type: 'string', values: ['Acme'] },
        ]);
      });

      it('should fall back to source:"shop" categories when no Allegro id is resolved (#1096)', async () => {
        await adapter.createOffer(
          createCmd({
            overrides: { categoryId: undefined },
            sourceCategories: [{ id: '12', name: 'Widgets' }, { id: '34' }],
          }),
        );

        expect(httpClient.post).toHaveBeenCalledTimes(1);
        const body = httpClient.post.mock.calls[0][1] as { externalCategories?: unknown };
        expect(body.externalCategories).toEqual([
          { source: 'shop', breadcrumb: [{ id: '12', name: 'Widgets' }, { id: '34' }] },
        ]);
      });

      it('should omit externalCategories and still POST when neither Allegro nor shop taxonomy is present (ADR-025 §3 relaxed)', async () => {
        await adapter.createOffer(createCmd({ overrides: { categoryId: undefined }, sourceCategories: [] }));

        expect(httpClient.post).toHaveBeenCalledTimes(1);
        const body = httpClient.post.mock.calls[0][1] as { externalCategories?: unknown };
        expect(body.externalCategories).toBeUndefined();
      });

      it('should omit externalAttributes when the category is present but no params map', async () => {
        await adapter.createOffer(createCmd({ overrides: { categoryId: '18654' } }));

        const body = httpClient.post.mock.calls[0][1] as Record<string, unknown>;
        expect(body).toHaveProperty('externalCategories');
        expect(body).not.toHaveProperty('externalAttributes');
      });

      it('should drop empty-id parameter entries', async () => {
        await adapter.createOffer(
          createCmd({
            parameters: [
              { id: '', values: ['x'], section: 'offer' },
              { id: '11323', valuesIds: ['11323_1'], section: 'offer' },
            ],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as { externalAttributes?: unknown };
        expect(body.externalAttributes).toEqual([
          { source: 'allegro', id: '11323', type: 'dictionary', values: [{ id: '11323_1' }] },
        ]);
      });

      it('should send a numeric rangeValue as an Erli range attribute (#4456)', async () => {
        await adapter.createOffer(
          createCmd({
            parameters: [{ id: '12345', rangeValue: { from: '1,5', to: '10' }, section: 'offer' }],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as Record<string, unknown>;
        expect(body.externalAttributes).toEqual(
          expect.arrayContaining([
            { source: 'allegro', id: '12345', type: 'range', values: { from: 1.5, to: 10 } },
          ]),
        );
      });

      it('should report a parameter it cannot send on the create result, not drop it silently (#4456)', async () => {
        const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        try {
          const result = await adapter.createOffer(
            createCmd({
              parameters: [
                { id: '12345', rangeValue: { from: 'abc', to: '10' }, section: 'offer' },
                { id: '67890', values: [], section: 'product' },
              ],
            }),
          );

          const body = httpClient.post.mock.calls[0][1] as Record<string, unknown>;
          expect(body.externalAttributes).toEqual(
            expect.not.arrayContaining([expect.objectContaining({ id: '12345' })]),
          );
          expect(result.status).toBe('draft');
          expect(result.validationErrors).toEqual([
            expect.objectContaining({ field: 'parameters.12345', code: 'PARAMETER_NOT_SENT' }),
            expect.objectContaining({ field: 'parameters.67890', code: 'PARAMETER_NOT_SENT' }),
          ]);
          expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('12345'));
        } finally {
          warnSpy.mockRestore();
        }
      });

      it('should carry no validationErrors when every parameter was sent', async () => {
        const result = await adapter.createOffer(
          createCmd({ parameters: [{ id: '1', valuesIds: ['1_1'], section: 'product' }] }),
        );

        expect(result).toEqual({ externalOfferId: VALID_ID, status: 'draft' });
      });
    });

    describe('adapter-supplied "Stan" (#4456)', () => {
      it('should declare "Stan" (11323) as supplied when the command carries a condition', () => {
        expect(isAdapterSuppliedParametersReader(adapter)).toBe(true);
        expect(adapter.getAdapterSuppliedParameterIds({ condition: 'new' })).toEqual(['11323']);
      });

      it('should declare nothing when there is no condition to derive "Stan" from', () => {
        expect(adapter.getAdapterSuppliedParameterIds({})).toEqual([]);
      });
    });

    describe('condition default (#1500)', () => {
      it('maps neutral condition "new" to a source:"allegro" Stan (11323_1) attribute', async () => {
        await adapter.createOffer(createCmd({ condition: 'new' }));

        const body = httpClient.post.mock.calls[0][1] as { externalAttributes?: unknown };
        expect(body.externalAttributes).toEqual([
          { source: 'allegro', id: '11323', type: 'dictionary', values: [{ id: '11323_1' }] },
        ]);
      });

      it('maps neutral condition "used" to Stan value 11323_2', async () => {
        await adapter.createOffer(createCmd({ condition: 'used' }));

        const body = httpClient.post.mock.calls[0][1] as { externalAttributes?: unknown };
        expect(body.externalAttributes).toEqual([
          { source: 'allegro', id: '11323', type: 'dictionary', values: [{ id: '11323_2' }] },
        ]);
      });

      it('does NOT double-set condition when the operator already supplied a Stan (11323) param', async () => {
        await adapter.createOffer(
          createCmd({
            condition: 'new',
            parameters: [{ id: '11323', valuesIds: ['11323_2'], section: 'offer' }],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as { externalAttributes?: unknown };
        // Operator's Stan wins; the default 'new' condition is not appended.
        expect(body.externalAttributes).toEqual([
          { source: 'allegro', id: '11323', type: 'dictionary', values: [{ id: '11323_2' }] },
        ]);
      });

      it('does not emit a Stan attribute when condition is absent', async () => {
        // Mirrors the Allegro "absent -> no Stan param" coverage: with no
        // condition and no operator params, no Stan (11323) attribute is added.
        await adapter.createOffer(createCmd());

        const body = httpClient.post.mock.calls[0][1] as { externalAttributes?: unknown };
        expect(body.externalAttributes).toBeUndefined();
      });

      it('appends condition before variant-group axes so group index refs stay valid', async () => {
        const groupId = `ol_product_${'c'.repeat(32)}`;
        await adapter.createOffer(
          createCmd({
            condition: 'new',
            variantGroup: { groupId, attributes: [{ name: 'Color', value: 'Red' }] },
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as {
          externalAttributes?: Array<{ id: string; index?: number }>;
          externalVariantGroup?: { attributes?: Array<string | number> };
        };
        // Condition attribute precedes the group axis; the group references the
        // axis by its absolute index (1), unaffected by the prepended condition.
        expect(body.externalAttributes?.[0]).toEqual({
          source: 'allegro',
          id: '11323',
          type: 'dictionary',
          values: [{ id: '11323_1' }],
        });
        expect(body.externalAttributes?.[1]).toMatchObject({
          source: 'shop',
          name: 'Color',
          values: ['Red'],
          index: 1,
        });
        expect(body.externalVariantGroup?.attributes).toEqual(['thumbnail', 1]);
      });

      it('keeps operator-Stan dedup and variant-group index integrity together', async () => {
        const groupId = `ol_product_${'d'.repeat(32)}`;
        await adapter.createOffer(
          createCmd({
            // Default condition 'new' plus an operator-supplied Stan param: the
            // operator wins (no double-set), and the appended group axis still
            // references its own absolute index after the operator attribute.
            condition: 'new',
            parameters: [{ id: '11323', valuesIds: ['11323_2'], section: 'offer' }],
            variantGroup: { groupId, attributes: [{ name: 'Color', value: 'Red' }] },
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as {
          externalAttributes?: Array<{ id: string; index?: number }>;
          externalVariantGroup?: { attributes?: Array<string | number> };
        };
        // Exactly one Stan attribute — the operator's (11323_2), not the default.
        const stanAttrs = (body.externalAttributes ?? []).filter((a) => a.id === '11323');
        expect(stanAttrs).toEqual([
          { source: 'allegro', id: '11323', type: 'dictionary', values: [{ id: '11323_2' }] },
        ]);
        // The group axis follows the single param attribute at index 1.
        expect(body.externalAttributes?.[1]).toMatchObject({
          source: 'shop',
          name: 'Color',
          values: ['Red'],
          index: 1,
        });
        expect(body.externalVariantGroup?.attributes).toEqual(['thumbnail', 1]);
      });
    });

    describe('variant grouping (#986/#1065)', () => {
      const GROUP_ID = `ol_product_${'b'.repeat(32)}`;

      it('should map a distinguishing axis to an indexed shop externalAttribute + an externalVariantGroup referencing it (#986)', async () => {
        await adapter.createOffer(
          createCmd({
            variantGroup: {
              groupId: GROUP_ID,
              attributes: [{ name: 'Color', value: 'Red' }],
            },
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as {
          externalVariantGroup?: unknown;
          externalAttributes?: unknown;
          attributes?: unknown;
        };
        // The axis becomes a shop-source externalAttribute carrying an explicit
        // index; the group references that index (Erli's verified wire shape),
        // behind "thumbnail" so the Erli seller panel can save the product (#4626).
        expect(body.externalAttributes).toEqual([
          { source: 'shop', id: 'Color', name: 'Color', type: 'string', values: ['Red'], index: 0 },
        ]);
        expect(body.externalVariantGroup).toEqual({
          id: GROUP_ID,
          source: 'integration',
          attributes: ['thumbnail', 0],
        });
        // The API rejects a top-level `attributes` field — it must not be sent.
        expect(body).not.toHaveProperty('attributes');
      });

      it('should list ungrouped (no externalVariantGroup/attributes) when no variantGroup is present', async () => {
        await adapter.createOffer(createCmd());

        const body = httpClient.post.mock.calls[0][1] as Record<string, unknown>;
        expect(body).not.toHaveProperty('externalVariantGroup');
        expect(body).not.toHaveProperty('attributes');
      });

      it('should ignore an empty groupId (treats as ungrouped)', async () => {
        await adapter.createOffer(createCmd({ variantGroup: { groupId: '', attributes: [] } }));

        const body = httpClient.post.mock.calls[0][1] as Record<string, unknown>;
        expect(body).not.toHaveProperty('externalVariantGroup');
        expect(body).not.toHaveProperty('attributes');
      });

      it('should give sibling variants the same group id while each posts to its own path', async () => {
        const variantA = `ol_variant_${'a'.repeat(32)}`;
        const variantB = `ol_variant_${'c'.repeat(32)}`;

        await adapter.createOffer(
          createCmd({
            internalVariantId: variantA,
            variantGroup: { groupId: GROUP_ID, attributes: [{ name: 'Color', value: 'Red' }] },
          }),
        );
        await adapter.createOffer(
          createCmd({
            internalVariantId: variantB,
            variantGroup: { groupId: GROUP_ID, attributes: [{ name: 'Color', value: 'Blue' }] },
          }),
        );

        const [pathA, bodyA] = httpClient.post.mock.calls[0] as [
          string,
          { externalVariantGroup?: { id?: string } },
        ];
        const [pathB, bodyB] = httpClient.post.mock.calls[1] as [
          string,
          { externalVariantGroup?: { id?: string } },
        ];
        expect(pathA).toBe(`products/${variantA}`);
        expect(pathB).toBe(`products/${variantB}`);
        expect(bodyA.externalVariantGroup?.id).toBe(GROUP_ID);
        expect(bodyB.externalVariantGroup?.id).toBe(GROUP_ID);
      });

      it('should NOT emit a group when the variant has no distinguishing axes (Erli requires ≥1)', async () => {
        await adapter.createOffer(createCmd({ variantGroup: { groupId: GROUP_ID, attributes: [] } }));

        const body = httpClient.post.mock.calls[0][1] as Record<string, unknown>;
        expect(body).not.toHaveProperty('externalVariantGroup');
        expect(body).not.toHaveProperty('attributes');
      });

      it('should index multiple distinguishing axes and reference them all in the group', async () => {
        await adapter.createOffer(
          createCmd({
            variantGroup: {
              groupId: GROUP_ID,
              attributes: [
                { name: 'Color', value: 'Red' },
                { name: 'Size', value: 'M' },
              ],
            },
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as {
          externalAttributes?: unknown;
          externalVariantGroup?: unknown;
        };
        expect(body.externalAttributes).toEqual([
          { source: 'shop', id: 'Color', name: 'Color', type: 'string', values: ['Red'], index: 0 },
          { source: 'shop', id: 'Size', name: 'Size', type: 'string', values: ['M'], index: 1 },
        ]);
        expect(body.externalVariantGroup).toEqual({
          id: GROUP_ID,
          source: 'integration',
          attributes: ['thumbnail', 0, 1],
        });
      });

      it('should never emit grouping on a field-update or quantity PATCH (create-only)', async () => {
        await adapter.updateOfferFields({ externalOfferId: VALID_ID, fields: { title: 'T' } });
        await adapter.updateOfferQuantity({ offerId: VALID_ID, quantity: 3 });

        for (const call of httpClient.patch.mock.calls) {
          const body = call[1] as Record<string, unknown>;
          expect(body).not.toHaveProperty('externalVariantGroup');
          expect(body).not.toHaveProperty('attributes');
        }
      });
    });

    describe('shop product features → externalAttributes (#1096 F2)', () => {
      const GROUP_ID = `ol_product_${'b'.repeat(32)}`;

      it('should emit each feature as a shop-source string externalAttribute with a positional index', async () => {
        await adapter.createOffer(
          createCmd({
            overrides: {}, // no Allegro category/params, so no param attributes precede
            sourceAttributes: [
              { id: 'material', name: 'Material', value: 'Ceramic' },
              { id: 'color', name: 'Color', value: 'Blue', unit: undefined },
            ],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as { externalAttributes?: unknown };
        expect(body.externalAttributes).toEqual([
          { source: 'shop', id: 'material', name: 'Material', type: 'string', values: ['Ceramic'], index: 0 },
          { source: 'shop', id: 'color', name: 'Color', type: 'string', values: ['Blue'], index: 1 },
        ]);
      });

      it('should carry the unit when a feature supplies one', async () => {
        await adapter.createOffer(
          createCmd({
            overrides: {},
            sourceAttributes: [{ id: 'weight', name: 'Weight', value: '500', unit: 'g' }],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as {
          externalAttributes?: Array<Record<string, unknown>>;
        };
        expect(body.externalAttributes?.[0]).toEqual({
          source: 'shop',
          id: 'weight',
          name: 'Weight',
          type: 'string',
          values: ['500'],
          index: 0,
          unit: 'g',
        });
      });

      it('should fall back to the feature name as id when the slug id is absent', async () => {
        await adapter.createOffer(
          createCmd({
            overrides: {},
            sourceAttributes: [{ name: 'Material', value: 'Ceramic' }],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as {
          externalAttributes?: Array<Record<string, unknown>>;
        };
        expect(body.externalAttributes?.[0]).toMatchObject({ id: 'Material', name: 'Material' });
      });

      it('should drop features with an empty name or value', async () => {
        await adapter.createOffer(
          createCmd({
            overrides: {},
            sourceAttributes: [
              { id: 'a', name: '', value: 'x' },
              { id: 'b', name: 'Material', value: '' },
              { id: 'c', name: 'Color', value: 'Red' },
            ],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as {
          externalAttributes?: Array<Record<string, unknown>>;
        };
        expect(body.externalAttributes).toEqual([
          { source: 'shop', id: 'c', name: 'Color', type: 'string', values: ['Red'], index: 0 },
        ]);
      });

      it('should append features AFTER Allegro param attributes (param indexes precede feature indexes)', async () => {
        await adapter.createOffer(
          createCmd({
            overrides: { categoryId: '18654' },
            parameters: [{ id: '11323', section: 'product', values: ['Acme'] }],
            sourceAttributes: [{ id: 'material', name: 'Material', value: 'Ceramic' }],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as {
          externalAttributes?: Array<Record<string, unknown>>;
        };
        // Param attribute first (no index on the #985 path), feature appended with
        // its absolute index = 1 (one preceding param attribute).
        expect(body.externalAttributes).toEqual([
          { source: 'allegro', id: '11323', type: 'string', values: ['Acme'] },
          { source: 'shop', id: 'material', name: 'Material', type: 'string', values: ['Ceramic'], index: 1 },
        ]);
      });

      it('should keep variant-group index refs valid when features are appended after the group axes', async () => {
        await adapter.createOffer(
          createCmd({
            overrides: {},
            variantGroup: { groupId: GROUP_ID, attributes: [{ name: 'Color', value: 'Red' }] },
            sourceAttributes: [{ id: 'material', name: 'Material', value: 'Ceramic' }],
          }),
        );

        const body = httpClient.post.mock.calls[0][1] as {
          externalAttributes?: Array<Record<string, unknown>>;
          externalVariantGroup?: { attributes?: Array<string | number> };
        };
        // Axis at index 0 (group references it), feature appended at index 1.
        expect(body.externalAttributes).toEqual([
          { source: 'shop', id: 'Color', name: 'Color', type: 'string', values: ['Red'], index: 0 },
          { source: 'shop', id: 'material', name: 'Material', type: 'string', values: ['Ceramic'], index: 1 },
        ]);
        // Group must reference ONLY the axis index (0), never the feature index (1).
        expect(body.externalVariantGroup?.attributes).toEqual(['thumbnail', 0]);
      });

      it('should omit externalAttributes entirely when there are no params, axes, or features', async () => {
        await adapter.createOffer(createCmd({ overrides: {} }));

        const body = httpClient.post.mock.calls[0][1] as Record<string, unknown>;
        expect(body).not.toHaveProperty('externalAttributes');
      });

      it('should never emit feature attributes on a field-update PATCH (create-only)', async () => {
        await adapter.updateOfferFields({ externalOfferId: VALID_ID, fields: { title: 'T' } });

        for (const call of httpClient.patch.mock.calls) {
          const body = call[1] as Record<string, unknown>;
          expect(body).not.toHaveProperty('externalAttributes');
        }
      });
    });
  });

  describe('updateOfferFields', () => {
    it('should issue a sparse PATCH touching only supplied fields', async () => {
      const cmd: UpdateOfferFieldsCommand = {
        externalOfferId: VALID_ID,
        fields: { title: 'New title' },
      };
      await adapter.updateOfferFields(cmd);

      expect(httpClient.patch).toHaveBeenCalledWith(`products/${VALID_ID}`, { name: 'New title' });
    });

    it('should map price + description when supplied', async () => {
      await adapter.updateOfferFields({
        externalOfferId: VALID_ID,
        fields: {
          price: { amount: '79.00', currency: 'PLN' },
          description: { sections: [{ items: [{ type: 'TEXT', content: 'Line 1' }] }] },
        },
      });
      expect(httpClient.patch).toHaveBeenCalledWith(`products/${VALID_ID}`, {
        price: 7900,
        description: 'Line 1',
      });
    });

    it('should flatten a multi-section / multi-item description with blank-line joins', async () => {
      await adapter.updateOfferFields({
        externalOfferId: VALID_ID,
        fields: {
          description: {
            sections: [
              { items: [{ type: 'TEXT', content: 'A' }, { type: 'TEXT', content: 'B' }] },
              { items: [{ type: 'TEXT', content: 'C' }] },
            ],
          },
        },
      });
      expect(httpClient.patch).toHaveBeenCalledWith(`products/${VALID_ID}`, {
        description: 'A\n\nB\n\nC',
      });
    });

    it('should reject a hostile externalOfferId', async () => {
      await expect(
        adapter.updateOfferFields({ externalOfferId: 'evil/../x', fields: { title: 'x' } }),
      ).rejects.toBeInstanceOf(ErliConfigException);
    });

    describe('frozen-field exclusion (#988)', () => {
      it('should read the live product via GET before patching', async () => {
        await adapter.updateOfferFields({ externalOfferId: VALID_ID, fields: { title: 'New' } });

        expect(httpClient.get).toHaveBeenCalledWith(`products/${VALID_ID}`);
      });

      it('should drop a supplied field that is frozen and patch the rest', async () => {
        httpClient.get.mockResolvedValue({ status: 200, data: { frozen: { price: true } } });

        await adapter.updateOfferFields({
          externalOfferId: VALID_ID,
          fields: { title: 'Keep me', price: { amount: '79.00', currency: 'PLN' } },
        });

        // price frozen → dropped; name survives.
        expect(httpClient.patch).toHaveBeenCalledWith(`products/${VALID_ID}`, { name: 'Keep me' });
      });

      it('should patch the full body when the GET returns an empty body (no frozen info)', async () => {
        // The client yields `data: undefined` for a 204 / empty-body 2xx; the read
        // must degrade to "nothing frozen" rather than throwing on current.frozen (#1061).
        httpClient.get.mockResolvedValue({ status: 200, data: undefined });

        await adapter.updateOfferFields({
          externalOfferId: VALID_ID,
          fields: { title: 'T', price: { amount: '5.00', currency: 'PLN' } },
        });

        expect(httpClient.patch).toHaveBeenCalledWith(`products/${VALID_ID}`, {
          name: 'T',
          price: 500,
        });
      });

      it('should patch every supplied field when none are frozen', async () => {
        httpClient.get.mockResolvedValue({
          status: 200,
          data: { frozen: { name: false, price: false } },
        });

        await adapter.updateOfferFields({
          externalOfferId: VALID_ID,
          fields: { title: 'T', price: { amount: '5.00', currency: 'PLN' } },
        });

        expect(httpClient.patch).toHaveBeenCalledWith(`products/${VALID_ID}`, {
          name: 'T',
          price: 500,
        });
      });

      it('should drop only the true-valued keys of a full frozen object (#1737 live shape)', async () => {
        // The live GET returns a full object with explicit false for un-frozen
        // fields; only `frozen[key] === true` must drop the key (#1737).
        httpClient.get.mockResolvedValue({
          status: 200,
          data: {
            frozen: { name: false, price: true, description: false, stock: false },
          },
        });

        await adapter.updateOfferFields({
          externalOfferId: VALID_ID,
          fields: { title: 'Keep me', price: { amount: '79.00', currency: 'PLN' } },
        });

        expect(httpClient.patch).toHaveBeenCalledWith(`products/${VALID_ID}`, { name: 'Keep me' });
      });

      it('should issue NO patch when every supplied field is frozen', async () => {
        httpClient.get.mockResolvedValue({
          status: 200,
          data: { frozen: { name: true, price: true } },
        });

        await adapter.updateOfferFields({
          externalOfferId: VALID_ID,
          fields: { title: 'T', price: { amount: '5.00', currency: 'PLN' } },
        });

        expect(httpClient.patch).not.toHaveBeenCalled();
      });

      describe('frozen-field report (#2262)', () => {
        it('should name the frozen fields by their NEUTRAL keys, not Erli wire names', async () => {
          // `title` -> `name` is the one place the two vocabularies differ, and
          // a core caller must not have to know Erli's spelling to read this.
          httpClient.get.mockResolvedValue({
            status: 200,
            data: { frozen: { name: true, price: false } },
          });

          const report = await adapter.updateOfferFields({
            externalOfferId: VALID_ID,
            fields: { title: 'T', price: { amount: '5.00', currency: 'PLN' } },
          });

          expect(report).toEqual({ frozenFields: [{ field: 'title' }] });
        });

        it('should carry the frozen rate the destination still holds', async () => {
          httpClient.get.mockResolvedValue({
            status: 200,
            data: { frozen: { taxRate: true }, taxRate: 'TAX_8' },
          });

          const report = await adapter.updateOfferFields({
            externalOfferId: VALID_ID,
            fields: { taxRate: '23' },
          });

          expect(report).toEqual({
            frozenFields: [{ field: 'taxRate', currentValue: 'TAX_8' }],
          });
        });

        it('should omit currentValue when the read did not echo the rate back', async () => {
          httpClient.get.mockResolvedValue({ status: 200, data: { frozen: { taxRate: true } } });

          const report = await adapter.updateOfferFields({
            externalOfferId: VALID_ID,
            fields: { taxRate: '23' },
          });

          expect(report).toEqual({ frozenFields: [{ field: 'taxRate' }] });
        });

        it('should still report when every supplied field was frozen and no PATCH went out', async () => {
          // The all-frozen case is exactly the one a caller most needs to hear
          // about; returning nothing would read as "declared nothing".
          httpClient.get.mockResolvedValue({ status: 200, data: { frozen: { taxRate: true } } });

          const report = await adapter.updateOfferFields({
            externalOfferId: VALID_ID,
            fields: { taxRate: '23' },
          });

          expect(httpClient.patch).not.toHaveBeenCalled();
          expect(report).toEqual({ frozenFields: [{ field: 'taxRate' }] });
        });

        it('should report an EMPTY frozen set when nothing was frozen', async () => {
          httpClient.get.mockResolvedValue({ status: 200, data: { frozen: { taxRate: false } } });

          const report = await adapter.updateOfferFields({
            externalOfferId: VALID_ID,
            fields: { taxRate: '23' },
          });

          expect(report).toEqual({ frozenFields: [] });
        });

        it('should report an empty frozen set on the 404 fail-open branch (unknown, not frozen)', async () => {
          // A read that carried no frozen info means UNKNOWN. Naming a field
          // here would assert a freeze the destination never reported.
          httpClient.get.mockRejectedValue(new ErliApiException('not found', 404));

          const report = await adapter.updateOfferFields({
            externalOfferId: VALID_ID,
            fields: { taxRate: '23' },
          });

          expect(report).toEqual({ frozenFields: [] });
        });
      });

      it('should fail open and PATCH the full body when the GET 404s in the cache-lag window', async () => {
        // ADR-025: a just-created offer GET-404s during Erli's ~20-min cache lag (#1061).
        httpClient.get.mockRejectedValue(new ErliApiException('not found', 404));

        await adapter.updateOfferFields({
          externalOfferId: VALID_ID,
          fields: { title: 'T', price: { amount: '5.00', currency: 'PLN' } },
        });

        expect(httpClient.patch).toHaveBeenCalledWith(`products/${VALID_ID}`, {
          name: 'T',
          price: 500,
        });
      });

      it('should re-throw a transient network/5xx GET error rather than failing open', async () => {
        // The client surfaces a transient 5xx / connection failure as
        // ErliNetworkException (NOT ErliApiException — only deterministic 4xx
        // become ErliApiException). Only a 404 fails open; everything else,
        // including this realistic transient error, must re-throw so the
        // runner's retry classifier decides (#1061).
        httpClient.get.mockRejectedValue(new ErliNetworkException('connection reset'));

        await expect(
          adapter.updateOfferFields({ externalOfferId: VALID_ID, fields: { title: 'T' } }),
        ).rejects.toBeInstanceOf(ErliNetworkException);
        expect(httpClient.patch).not.toHaveBeenCalled();
      });

      it('should re-throw a non-404 ErliApiException (e.g. 403) rather than failing open', async () => {
        httpClient.get.mockRejectedValue(new ErliApiException('forbidden', 403));

        await expect(
          adapter.updateOfferFields({ externalOfferId: VALID_ID, fields: { title: 'T' } }),
        ).rejects.toBeInstanceOf(ErliApiException);
        expect(httpClient.patch).not.toHaveBeenCalled();
      });
    });
  });

  describe('updateOfferQuantity', () => {
    it('should PATCH only the stock field', async () => {
      const cmd: UpdateOfferQuantityCommand = { offerId: VALID_ID, quantity: 7 };
      await adapter.updateOfferQuantity(cmd);

      expect(httpClient.patch).toHaveBeenCalledWith(`products/${VALID_ID}`, { stock: 7 });
    });

    it('should NOT pre-fetch the product (hot inventory path stays single-call, #988 §3d)', async () => {
      await adapter.updateOfferQuantity({ offerId: VALID_ID, quantity: 7 });

      expect(httpClient.get).not.toHaveBeenCalled();
      expect(httpClient.patch).toHaveBeenCalledTimes(1);
    });

    it('should reject a hostile offerId', async () => {
      await expect(
        adapter.updateOfferQuantity({ offerId: 'evil/../x', quantity: 1 }),
      ).rejects.toBeInstanceOf(ErliConfigException);
    });
  });

  describe('getOfferStatus (#989)', () => {
    it('should be detectable as an OfferStatusReader', () => {
      expect(isOfferStatusReader(adapter)).toBe(true);
    });

    describe('category problem names the missing Erli attributes (#4456)', () => {
      const productWithCategoryProblem = {
        status: 'inactive',
        buyableProblems: ['category'],
        categories: [
          [
            { id: 1, name: 'Dom i Ogród' },
            { id: 1000, name: 'Zestawy halloweenowe' },
          ],
        ],
        attributes: [{ id: 99, name: 'Stan' }],
      };

      it('should name the required attributes the product is missing', async () => {
        httpClient.get.mockResolvedValueOnce({ status: 200, data: productWithCategoryProblem });
        httpClient.post.mockResolvedValueOnce({
          status: 200,
          // The swagger documents an array of arrays; the adapter reads both shapes.
          data: [
            [
              { id: 99, name: 'Stan', required: true },
              { id: 9034, name: 'Kod produktu', required: true },
              { id: 10897, name: 'Marka', required: true },
              { id: 7529, name: 'Waga (z opakowaniem)' },
            ],
          ],
        });

        const result = await adapter.getOfferStatus(VALID_ID);

        expect(httpClient.post).toHaveBeenCalledWith('dictionaries/attributes/_search', {
          categoryId: 1000,
        });
        expect(result.validationErrors).toEqual([
          expect.objectContaining({
            code: 'category',
            summary: 'Missing category attributes: Kod produktu, Marka',
            message: expect.stringContaining('"Zestawy halloweenowe"'),
          }),
        ]);
      });

      it('should keep the generic sentence when Erli placed the product in no category of its own', async () => {
        httpClient.get.mockResolvedValueOnce({
          status: 200,
          data: { status: 'inactive', buyableProblems: ['category'] },
        });

        const result = await adapter.getOfferStatus(VALID_ID);

        expect(httpClient.post).not.toHaveBeenCalled();
        expect(result.validationErrors).toEqual([
          expect.objectContaining({ code: 'category', summary: 'Category not accepted' }),
        ]);
      });

      it('should keep the generic sentence when the attribute lookup fails, never failing the status read', async () => {
        httpClient.get.mockResolvedValueOnce({ status: 200, data: productWithCategoryProblem });
        httpClient.post.mockRejectedValueOnce(new ErliApiException('boom', 500, 'conn-1'));

        const result = await adapter.getOfferStatus(VALID_ID);

        expect(result.publicationStatus).toBe('inactive');
        expect(result.validationErrors).toEqual([
          expect.objectContaining({ code: 'category', summary: 'Category not accepted' }),
        ]);
      });

      it('should not look anything up when Erli reports no category problem', async () => {
        httpClient.get.mockResolvedValueOnce({
          status: 200,
          data: { ...productWithCategoryProblem, buyableProblems: ['delivery'] },
        });

        await adapter.getOfferStatus(VALID_ID);

        expect(httpClient.post).not.toHaveBeenCalled();
      });

      // The usual case, seen live on the Erli sandbox: Erli placed the product in
      // none of its own categories, and echoes back only what was sent.
      it('should name the borrowed Allegro parameters that were never sent when Erli placed no category', async () => {
        const catalogClient = {
          fetchCategories: jest.fn(),
          fetchCategoryParameters: jest.fn().mockResolvedValue([
            { id: '11323', name: 'Stan', required: true, section: 'offer' },
            { id: '248811', name: 'Marka', required: true, section: 'product' },
            { id: '224017', name: 'Kod producenta', required: true, section: 'product' },
            { id: '225693', name: 'EAN (GTIN)', required: true, section: 'product' },
            { id: '999', name: 'Rozmiar', required: true, section: 'product', dependsOn: { parameterId: '1' } },
            { id: '17448', name: 'Waga', required: false, section: 'product' },
          ]),
        } as unknown as jest.Mocked<AllegroCategoryCatalogClient>;
        const wired = new ErliOfferManagerAdapter(
          'conn-1',
          ERLI_ADAPTER_KEY,
          httpClient,
          { period: 2, unit: 'day' },
          undefined,
          catalogClient,
        );
        httpClient.get.mockResolvedValueOnce({
          status: 200,
          data: {
            status: 'active',
            buyableProblems: ['category'],
            categories: [],
            ean: '5901234123457',
            externalCategories: [{ source: 'allegro', breadcrumb: [{ id: '5556' }] }],
            externalAttributes: [
              { source: 'allegro', id: '11323' },
              { source: 'shop', id: 'Kolor' },
            ],
          },
        });

        const result = await wired.getOfferStatus(VALID_ID);

        expect(catalogClient.fetchCategoryParameters).toHaveBeenCalledWith('5556');
        expect(httpClient.post).not.toHaveBeenCalled();
        expect(result.validationErrors).toEqual([
          expect.objectContaining({
            code: 'category',
            summary: 'Missing category attributes: Marka, Kod producenta',
            message: expect.stringContaining('sent without these required category parameters'),
          }),
        ]);
      });

      // Seen live on the Erli sandbox: every required parameter was sent, yet
      // Erli kept `category` and placed the product nowhere, while the same
      // flow in a category Erli knows became buyable.
      it('should say Erli placed the offer in no category when every required parameter was sent', async () => {
        const catalogClient = {
          fetchCategories: jest.fn(),
          fetchCategoryParameters: jest.fn().mockResolvedValue([
            { id: '11323', name: 'Stan', required: true, section: 'offer' },
            { id: '248811', name: 'Marka', required: true, section: 'product' },
            { id: '17448', name: 'Waga', required: false, section: 'product' },
          ]),
        } as unknown as jest.Mocked<AllegroCategoryCatalogClient>;
        const wired = new ErliOfferManagerAdapter(
          'conn-1',
          ERLI_ADAPTER_KEY,
          httpClient,
          { period: 2, unit: 'day' },
          undefined,
          catalogClient,
        );
        httpClient.get.mockResolvedValueOnce({
          status: 200,
          data: {
            status: 'active',
            buyableProblems: ['category'],
            categories: [],
            externalCategories: [{ source: 'allegro', breadcrumb: [{ id: '317641' }] }],
            externalAttributes: [
              { source: 'allegro', id: '11323' },
              { source: 'allegro', id: '248811' },
            ],
          },
        });

        const result = await wired.getOfferStatus(VALID_ID);

        expect(result.validationErrors).toEqual([
          expect.objectContaining({
            code: 'category',
            summary: 'Category not placed on Erli',
            message: expect.stringContaining('none of its own categories for the Allegro category 317641'),
          }),
        ]);
      });

      it('should keep the generic sentence when Erli does not report the product attributes', async () => {
        httpClient.get.mockResolvedValueOnce({
          status: 200,
          data: { ...productWithCategoryProblem, attributes: undefined },
        });

        const result = await adapter.getOfferStatus(VALID_ID);

        expect(httpClient.post).not.toHaveBeenCalled();
        expect(result.validationErrors).toEqual([
          expect.objectContaining({ code: 'category', summary: 'Category not accepted' }),
        ]);
      });

      it('should keep the generic sentence when Erli does not echo the sent Allegro parameters', async () => {
        const catalogClient = {
          fetchCategories: jest.fn(),
          fetchCategoryParameters: jest.fn().mockResolvedValue([
            { id: '248811', name: 'Marka', required: true, section: 'product' },
          ]),
        } as unknown as jest.Mocked<AllegroCategoryCatalogClient>;
        const wired = new ErliOfferManagerAdapter(
          'conn-1',
          ERLI_ADAPTER_KEY,
          httpClient,
          { period: 2, unit: 'day' },
          undefined,
          catalogClient,
        );
        httpClient.get.mockResolvedValueOnce({
          status: 200,
          data: {
            status: 'active',
            buyableProblems: ['category'],
            categories: [],
            externalCategories: [{ source: 'allegro', breadcrumb: [{ id: '5556' }] }],
          },
        });

        const result = await wired.getOfferStatus(VALID_ID);

        expect(catalogClient.fetchCategoryParameters).not.toHaveBeenCalled();
        expect(result.validationErrors).toEqual([
          expect.objectContaining({ code: 'category', summary: 'Category not accepted' }),
        ]);
      });

      it('should read the borrowed Allegro parameter schema from the cache when one is wired', async () => {
        const catalogClient = {
          fetchCategories: jest.fn(),
          fetchCategoryParameters: jest.fn(),
        } as unknown as jest.Mocked<AllegroCategoryCatalogClient>;
        const cache = {
          get: jest.fn().mockResolvedValue([
            { id: '248811', name: 'Marka', required: true, section: 'product' },
          ]),
          set: jest.fn(),
          delete: jest.fn(),
        } as unknown as CachePort;
        const wired = new ErliOfferManagerAdapter(
          'conn-1',
          ERLI_ADAPTER_KEY,
          httpClient,
          { period: 2, unit: 'day' },
          cache,
          catalogClient,
        );
        httpClient.get.mockResolvedValueOnce({
          status: 200,
          data: {
            status: 'active',
            buyableProblems: ['category'],
            categories: [],
            externalCategories: [{ source: 'allegro', breadcrumb: [{ id: '5556' }] }],
            externalAttributes: [],
          },
        });

        const result = await wired.getOfferStatus(VALID_ID);

        expect(cache.get).toHaveBeenCalledWith('erli:allegro-category-parameters:conn-1:5556');
        expect(catalogClient.fetchCategoryParameters).not.toHaveBeenCalled();
        expect(result.validationErrors[0]?.summary).toBe('Missing category attributes: Marka');
      });

      it('should read the attribute list from the cache when one is wired', async () => {
        const cache = {
          get: jest.fn().mockResolvedValue([{ id: 10897, name: 'Marka', required: true }]),
          set: jest.fn(),
          delete: jest.fn(),
        } as unknown as CachePort;
        const cached = new ErliOfferManagerAdapter(
          'conn-1',
          ERLI_ADAPTER_KEY,
          httpClient,
          { period: 2, unit: 'day' },
          cache,
        );
        httpClient.get.mockResolvedValueOnce({ status: 200, data: productWithCategoryProblem });

        const result = await cached.getOfferStatus(VALID_ID);

        expect(httpClient.post).not.toHaveBeenCalled();
        expect(result.validationErrors[0]?.summary).toBe('Missing category attributes: Marka');
      });
    });

    it.each([
      ['active', 'active'],
      ['inactive', 'inactive'],
      [undefined, 'inactive'],
      [null, 'inactive'],
    ])('should map Erli status %s → publicationStatus %s', async (erliStatus, expected) => {
      httpClient.get.mockResolvedValueOnce({ status: 200, data: { status: erliStatus } });

      const result = await adapter.getOfferStatus(VALID_ID);

      expect(result.publicationStatus).toBe(expected);
      expect(result.validationErrors).toEqual([]);
      expect(httpClient.get).toHaveBeenCalledWith(`products/${VALID_ID}`);
    });

    it('should carry each buyableProblem as a neutral validation error keyed by its raw Erli code (#2231)', async () => {
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        data: { status: 'inactive', buyableProblems: ['missingTaxRate'] },
      });

      const result = await adapter.getOfferStatus(VALID_ID);

      expect(result.publicationStatus).toBe('inactive');
      expect(result.validationErrors).toEqual([
        {
          code: 'missingTaxRate',
          summary: 'No VAT rate set on Erli',
          message:
            'Erli needs a tax rate before the offer can be sold. Set it on the product and publish again.',
          scope: 'offer',
        },
      ]);
    });

    it('should report an archived product as ended, not inactive (#2231)', async () => {
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        data: { status: 'inactive', archived: true, buyableProblems: ['archived'] },
      });

      const result = await adapter.getOfferStatus(VALID_ID);

      // `ended` is the only bucket the duplicate guard treats as re-listable, and
      // an archived Erli product genuinely cannot be bought.
      expect(result.publicationStatus).toBe('ended');
      expect(result.validationErrors.map((error) => error.code)).toEqual(['archived']);
    });

    it('should keep an active offer active while still reporting its problems (#2231)', async () => {
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        data: { status: 'active', buyableProblems: ['stock'] },
      });

      const result = await adapter.getOfferStatus(VALID_ID);

      // Erli is the authority on publication; OL does not overrule it.
      expect(result.publicationStatus).toBe('active');
      expect(result.validationErrors.map((error) => error.code)).toEqual(['stock']);
    });

    it('should scope the three shop-level reasons to the account (#2231)', async () => {
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        data: { status: 'inactive', buyableProblems: ['shopKyc', 'delivery'] },
      });

      const result = await adapter.getOfferStatus(VALID_ID);

      expect(result.validationErrors.map((error) => [error.code, error.scope])).toEqual([
        // Shop-level sorts first: it is the one an operator can fix once for
        // every offer on the connection.
        ['shopKyc', 'account'],
        ['delivery', 'offer'],
      ]);
    });

    it('should throw OfferNotFoundOnMarketplaceException on a 404', async () => {
      httpClient.get.mockRejectedValueOnce(new ErliApiException('not found', 404));

      await expect(adapter.getOfferStatus(VALID_ID)).rejects.toBeInstanceOf(
        OfferNotFoundOnMarketplaceException,
      );
    });

    it('should propagate non-404 transport errors', async () => {
      httpClient.get.mockRejectedValueOnce(new ErliApiException('server error', 500));

      await expect(adapter.getOfferStatus(VALID_ID)).rejects.toBeInstanceOf(ErliApiException);
    });

    it('should reject a hostile externalOfferId before any GET', async () => {
      await expect(adapter.getOfferStatus('evil/../x')).rejects.toBeInstanceOf(ErliConfigException);
      expect(httpClient.get).not.toHaveBeenCalled();
    });

    it('should carry commercial (price + availableQuantity) off the same fetched product (#2024)', async () => {
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        // Erli represents money as an integer in grosze (minor units), PLN-only.
        data: { status: 'active', price: 3490, stock: 16 },
      });

      const result = await adapter.getOfferStatus(VALID_ID);

      expect(httpClient.get).toHaveBeenCalledTimes(1);
      expect(result.commercial).toEqual({
        price: { amount: '34.90', currency: 'PLN' },
        availableQuantity: 16,
      });
    });

    it('should report availableQuantity as null when stock is absent (#2024)', async () => {
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        data: { status: 'active', price: 1000 },
      });

      const result = await adapter.getOfferStatus(VALID_ID);

      expect(result.commercial).toEqual({
        price: { amount: '10.00', currency: 'PLN' },
        availableQuantity: null,
      });
    });

    it('should report price as null but keep the quantity when the product carries no price (#2024)', async () => {
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        data: { status: 'active', stock: 4 },
      });

      const result = await adapter.getOfferStatus(VALID_ID);

      expect(result.commercial).toEqual({ price: null, availableQuantity: 4 });
    });

    it('should report price as null rather than 0.00 when the wire carries an explicit null (#2024)', async () => {
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        // Untyped wire JSON: `price: null` would divide to a fabricated "0.00".
        data: { status: 'active', price: null, stock: 2 },
      });

      const result = await adapter.getOfferStatus(VALID_ID);

      expect(result.commercial).toEqual({ price: null, availableQuantity: 2 });
    });

    it('should report price as null rather than "NaN" for a non-finite price (#2024)', async () => {
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        // Postgres `numeric` accepts 'NaN', so an unguarded toFixed would store it silently.
        data: { status: 'active', price: Number.NaN, stock: 2 },
      });

      const result = await adapter.getOfferStatus(VALID_ID);

      expect(result.commercial).toEqual({ price: null, availableQuantity: 2 });
    });
  });

  describe('getOffer (#464 — OfferReader)', () => {
    // A representative live read-side product resource (shape verified against
    // the sandbox GET /products/{externalId}): grosze price, public image url,
    // breadcrumb-path categories, flat HTML externalDescription.
    const productResource = {
      externalId: VALID_ID,
      name: 'Swieca sojowa zapachowa 200g Aura',
      externalDescription: '<p>Naturalna swieca sojowa.</p>',
      ean: '5900000000114',
      price: 3490,
      stock: 16,
      status: 'active',
      slug: 'swieca-sojowa-200g-aura',
      marketplaceId: 843284,
      images: [
        { url: 'https://presta.demo.openlinker.io/img/p/1/6/16.jpg', internalUrl: 'https://cdn/1.webp' },
        { url: 'https://presta.demo.openlinker.io/img/p/1/7/17.jpg' },
      ],
      categories: [[{ id: 1, name: 'Dom i Ogród' }, { id: 1013, name: 'Pozostałe' }]],
    };

    it('should be detectable as an OfferReader', () => {
      expect(isOfferReader(adapter)).toBe(true);
    });

    it('should map the Erli product resource onto a neutral MarketplaceOffer', async () => {
      httpClient.get.mockResolvedValueOnce({ status: 200, data: productResource });

      const offer = await adapter.getOffer({ externalId: VALID_ID });

      expect(httpClient.get).toHaveBeenCalledWith(`products/${VALID_ID}`);
      expect(offer).toEqual({
        externalId: VALID_ID,
        title: 'Swieca sojowa zapachowa 200g Aura',
        description: '<p>Naturalna swieca sojowa.</p>',
        imageUrl: 'https://presta.demo.openlinker.io/img/p/1/6/16.jpg',
        price: { amount: '34.90', currency: 'PLN' },
        availableQuantity: 16,
        status: 'active',
        category: { id: '1013', name: 'Pozostałe' },
      });
    });

    it('should build the public marketplaceUrl when a web host, slug and marketplaceId are present', async () => {
      const webAdapter = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        { period: 2, unit: 'day' },
        undefined,
        undefined,
        'https://sandbox.erli.dev',
      );
      httpClient.get.mockResolvedValueOnce({ status: 200, data: productResource });

      const offer = await webAdapter.getOffer({ externalId: VALID_ID });

      expect(offer.marketplaceUrl).toBe('https://sandbox.erli.dev/produkt/swieca-sojowa-200g-aura,843284');
    });

    it('should omit marketplaceUrl when the slug or marketplaceId is missing (even with a web host)', async () => {
      const webAdapter = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        { period: 2, unit: 'day' },
        undefined,
        undefined,
        'https://sandbox.erli.dev',
      );
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        data: { ...productResource, slug: undefined },
      });

      const offer = await webAdapter.getOffer({ externalId: VALID_ID });

      expect(offer.marketplaceUrl).toBeUndefined();
    });

    it('should omit marketplaceUrl when no web host is wired', async () => {
      httpClient.get.mockResolvedValueOnce({ status: 200, data: productResource });

      const offer = await adapter.getOffer({ externalId: VALID_ID });

      expect(offer.marketplaceUrl).toBeUndefined();
    });

    it('should default missing fields defensively (empty title, 0 price/qty)', async () => {
      httpClient.get.mockResolvedValueOnce({ status: 200, data: {} });

      const offer = await adapter.getOffer({ externalId: VALID_ID });

      expect(offer.title).toBe('');
      expect(offer.price).toEqual({ amount: '0.00', currency: 'PLN' });
      expect(offer.availableQuantity).toBe(0);
      expect(offer.status).toBe('unknown');
      expect(offer.category).toBeUndefined();
      expect(offer.imageUrl).toBeUndefined();
    });

    it('should throw OfferNotFoundOnMarketplaceException on a 404 (read-after-write lag / deleted)', async () => {
      httpClient.get.mockRejectedValueOnce(new ErliApiException('not found', 404));

      await expect(adapter.getOffer({ externalId: VALID_ID })).rejects.toBeInstanceOf(
        OfferNotFoundOnMarketplaceException,
      );
    });

    it('should propagate non-404 transport errors', async () => {
      httpClient.get.mockRejectedValueOnce(new ErliApiException('server error', 500));

      await expect(adapter.getOffer({ externalId: VALID_ID })).rejects.toBeInstanceOf(
        ErliApiException,
      );
    });

    it('should reject a hostile externalId before any GET', async () => {
      await expect(adapter.getOffer({ externalId: 'evil/../x' })).rejects.toBeInstanceOf(
        ErliConfigException,
      );
      expect(httpClient.get).not.toHaveBeenCalled();
    });
  });

  describe('frozen-stock cache flag (#1066)', () => {
    let cache: jest.Mocked<CachePort>;
    let cachedAdapter: ErliOfferManagerAdapter;
    const EXPECTED_KEY = `erli:frozen-stock:conn-1:${VALID_ID}`;
    // Imported from the adapter — single source of truth, no hand-synced copy.
    const EXPECTED_TTL = ERLI_FROZEN_STOCK_CACHE_TTL_SEC;

    beforeEach(() => {
      cache = {
        get: jest.fn().mockResolvedValue(null),
        set: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      cachedAdapter = new ErliOfferManagerAdapter('conn-1', ERLI_ADAPTER_KEY, httpClient, undefined, cache);
    });

    it('should skip the stock PATCH after reconciliation observed a frozen stock (write→read round-trip)', async () => {
      // Linchpin: writer (getOfferStatus) and reader (updateOfferQuantity) MUST
      // build the same key. Drive a real round-trip through one mocked cache.
      const store = new Map<string, unknown>();
      cache.set.mockImplementation((key, value) => {
        store.set(key, value);
        return Promise.resolve();
      });
      cache.get.mockImplementation((key) => Promise.resolve((store.get(key) ?? null) as never));
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        data: { status: 'active', frozen: { stock: true } },
      });

      await cachedAdapter.getOfferStatus(VALID_ID);
      await cachedAdapter.updateOfferQuantity({ offerId: VALID_ID, quantity: 7 });

      expect(httpClient.patch).not.toHaveBeenCalled();
    });

    it('should NOT PATCH stock when the cached flag is true (frozen → skipped)', async () => {
      cache.get.mockResolvedValue(true);

      await cachedAdapter.updateOfferQuantity({ offerId: VALID_ID, quantity: 7 });

      expect(cache.get).toHaveBeenCalledWith(EXPECTED_KEY);
      expect(httpClient.patch).not.toHaveBeenCalled();
    });

    it('should PATCH stock when the cached flag is absent (not-frozen → pushed)', async () => {
      cache.get.mockResolvedValue(null);

      await cachedAdapter.updateOfferQuantity({ offerId: VALID_ID, quantity: 7 });

      expect(httpClient.patch).toHaveBeenCalledWith(`products/${VALID_ID}`, { stock: 7 });
    });

    it('should PATCH stock when the cache read errors (fail-open)', async () => {
      cache.get.mockRejectedValue(new Error('redis down'));

      await cachedAdapter.updateOfferQuantity({ offerId: VALID_ID, quantity: 7 });

      expect(httpClient.patch).toHaveBeenCalledWith(`products/${VALID_ID}`, { stock: 7 });
    });

    it('should not touch the cache and still run the push path for a hostile id', async () => {
      await expect(
        cachedAdapter.updateOfferQuantity({ offerId: 'not-a-valid-id', quantity: 1 }),
      ).rejects.toBeInstanceOf(ErliConfigException);

      expect(cache.get).not.toHaveBeenCalled();
    });

    it('should produce disjoint keys per connection for the same variant id', async () => {
      const adapterA = new ErliOfferManagerAdapter('conn-A', ERLI_ADAPTER_KEY, httpClient, undefined, cache);
      const adapterB = new ErliOfferManagerAdapter('conn-B', ERLI_ADAPTER_KEY, httpClient, undefined, cache);

      await adapterA.updateOfferQuantity({ offerId: VALID_ID, quantity: 1 });
      await adapterB.updateOfferQuantity({ offerId: VALID_ID, quantity: 1 });

      const keyA = cache.get.mock.calls[0][0];
      const keyB = cache.get.mock.calls[1][0];
      expect(keyA).toBe(`erli:frozen-stock:conn-A:${VALID_ID}`);
      expect(keyB).toBe(`erli:frozen-stock:conn-B:${VALID_ID}`);
      expect(keyA).not.toBe(keyB);
    });

    it('should set the flag with the TTL when reconciliation sees a frozen stock', async () => {
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        data: { status: 'active', frozen: { stock: true } },
      });

      await cachedAdapter.getOfferStatus(VALID_ID);

      expect(cache.set).toHaveBeenCalledWith(EXPECTED_KEY, true, EXPECTED_TTL);
      expect(cache.delete).not.toHaveBeenCalled();
    });

    it('should delete the flag (not store false) when reconciliation sees stock not frozen', async () => {
      httpClient.get.mockResolvedValueOnce({
        status: 200,
        data: { status: 'active', frozen: { stock: false } },
      });

      await cachedAdapter.getOfferStatus(VALID_ID);

      expect(cache.delete).toHaveBeenCalledWith(EXPECTED_KEY);
      expect(cache.set).not.toHaveBeenCalled();
    });

    it('should leave the cache untouched on a bodyless 2xx (frozen undefined)', async () => {
      httpClient.get.mockResolvedValueOnce({ status: 200, data: undefined });

      await cachedAdapter.getOfferStatus(VALID_ID);

      expect(cache.set).not.toHaveBeenCalled();
      expect(cache.delete).not.toHaveBeenCalled();
    });

    it('should not touch the cache when getOfferStatus 404s', async () => {
      httpClient.get.mockRejectedValueOnce(new ErliApiException('not found', 404));

      await expect(cachedAdapter.getOfferStatus(VALID_ID)).rejects.toBeInstanceOf(
        OfferNotFoundOnMarketplaceException,
      );
      expect(cache.set).not.toHaveBeenCalled();
      expect(cache.delete).not.toHaveBeenCalled();
    });

    it('should opportunistically set the flag from updateOfferFields (secondary writer)', async () => {
      httpClient.get.mockResolvedValue({ status: 200, data: { frozen: { stock: true } } });

      await cachedAdapter.updateOfferFields({ externalOfferId: VALID_ID, fields: { title: 'T' } });

      expect(cache.set).toHaveBeenCalledWith(EXPECTED_KEY, true, EXPECTED_TTL);
    });

    it('should issue NO GET on the hot quantity path whether frozen or not (#1066 AC)', async () => {
      cache.get.mockResolvedValueOnce(true);
      await cachedAdapter.updateOfferQuantity({ offerId: VALID_ID, quantity: 7 });
      cache.get.mockResolvedValueOnce(null);
      await cachedAdapter.updateOfferQuantity({ offerId: VALID_ID, quantity: 7 });

      expect(httpClient.get).not.toHaveBeenCalled();
    });
  });

  describe('restoreStockOnCancellation (#997 Half B / #1146 — OfferStockRestorer)', () => {
    const OFFER_A = `ol_variant_${'a'.repeat(32)}`;
    const OFFER_B = `ol_variant_${'b'.repeat(32)}`;

    it('sets the absolute target per offer (never reads back Erli stock)', async () => {
      await adapter.restoreStockOnCancellation([
        { externalOfferId: OFFER_A, quantity: 5 },
        { externalOfferId: OFFER_B, quantity: 12 },
      ]);

      // NO Erli read-back happens (no GET on the hot path).
      expect(httpClient.get).not.toHaveBeenCalled();
      // Absolute-set PATCH per offer with the core-resolved quantity.
      expect(httpClient.patch).toHaveBeenCalledTimes(2);
      expect(httpClient.patch).toHaveBeenCalledWith(`products/${OFFER_A}`, { stock: 5 });
      expect(httpClient.patch).toHaveBeenCalledWith(`products/${OFFER_B}`, { stock: 12 });
    });

    it('restores to 0 when the target quantity is 0 (master authoritative incl. 0)', async () => {
      await adapter.restoreStockOnCancellation([{ externalOfferId: OFFER_A, quantity: 0 }]);

      expect(httpClient.patch).toHaveBeenCalledWith(`products/${OFFER_A}`, { stock: 0 });
    });

    it('is a no-op when the cancelled order has no Erli offer mapping (empty targets)', async () => {
      await adapter.restoreStockOnCancellation([]);

      expect(httpClient.patch).not.toHaveBeenCalled();
    });
  });

  describe('fetchResponsibleProducers (#1531 — ResponsibleProducerReader)', () => {
    it('maps GET /dictionaries/responsibleProducers items to neutral ResponsibleProducerEntry[]', async () => {
      httpClient.get.mockResolvedValue({
        status: 200,
        data: [
          { id: 1, name: 'ACME Sp. z o.o.' },
          { id: 42, name: 'Importer Ltd' },
        ],
      });

      const result = await adapter.fetchResponsibleProducers();

      expect(httpClient.get).toHaveBeenCalledWith('dictionaries/responsibleProducers');
      expect(result).toEqual([
        { id: '1', name: 'ACME Sp. z o.o.', kind: 'PRODUCER' },
        { id: '42', name: 'Importer Ltd', kind: 'PRODUCER' },
      ]);
    });

    it('drops items without a usable name and tolerates an empty/bodyless response', async () => {
      httpClient.get.mockResolvedValue({ status: 200, data: undefined });

      await expect(adapter.fetchResponsibleProducers()).resolves.toEqual([]);
    });

    it('caches the mapped result per connection when a cache is wired', async () => {
      const cache: jest.Mocked<CachePort> = {
        get: jest.fn().mockResolvedValue(null),
        set: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      const cached = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        { period: 2, unit: 'day' },
        cache,
      );
      httpClient.get.mockResolvedValue({ status: 200, data: [{ id: 7, name: 'Producent' }] });

      const result = await cached.fetchResponsibleProducers();

      expect(result).toEqual([{ id: '7', name: 'Producent', kind: 'PRODUCER' }]);
      expect(cache.set).toHaveBeenCalledWith(
        'erli:responsible-producers:conn-1',
        [{ id: '7', name: 'Producent', kind: 'PRODUCER' }],
        ERLI_RESPONSIBLE_PRODUCERS_CACHE_TTL_SEC,
      );
    });

    it('returns the cached value without hitting the API on a cache hit', async () => {
      const cache: jest.Mocked<CachePort> = {
        get: jest.fn().mockResolvedValue([{ id: '9', name: 'Cached', kind: 'PRODUCER' }]),
        set: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      const cached = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        { period: 2, unit: 'day' },
        cache,
      );

      const result = await cached.fetchResponsibleProducers();

      expect(result).toEqual([{ id: '9', name: 'Cached', kind: 'PRODUCER' }]);
      expect(httpClient.get).not.toHaveBeenCalled();
    });
  });

  describe('listDeliveryPriceLists (#1530 — DeliveryPriceListReader)', () => {
    it('maps GET /delivery/priceLists items ({id,name}) to neutral DeliveryPriceList[]', async () => {
      httpClient.get.mockResolvedValue({
        status: 200,
        data: [
          { id: 1, name: '*' },
          { id: 42, name: 'Kurier' },
        ],
      });

      const result = await adapter.listDeliveryPriceLists();

      expect(httpClient.get).toHaveBeenCalledWith('delivery/priceLists');
      expect(result).toEqual([
        { id: '1', name: '*' },
        { id: '42', name: 'Kurier' },
      ]);
    });

    it('drops items without a usable name and tolerates an empty/bodyless response', async () => {
      httpClient.get.mockResolvedValue({ status: 200, data: undefined });

      await expect(adapter.listDeliveryPriceLists()).resolves.toEqual([]);
    });

    it('caches the mapped result per connection when a cache is wired', async () => {
      const cache: jest.Mocked<CachePort> = {
        get: jest.fn().mockResolvedValue(null),
        set: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      const cached = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        { period: 2, unit: 'day' },
        cache,
      );
      httpClient.get.mockResolvedValue({ status: 200, data: [{ id: 7, name: 'Standard' }] });

      const result = await cached.listDeliveryPriceLists();

      expect(result).toEqual([{ id: '7', name: 'Standard' }]);
      expect(cache.set).toHaveBeenCalledWith(
        'erli:delivery-price-lists:conn-1',
        [{ id: '7', name: 'Standard' }],
        expect.any(Number),
      );
    });

    it('returns the cached value without hitting the API on a cache hit', async () => {
      const cache: jest.Mocked<CachePort> = {
        get: jest.fn().mockResolvedValue([{ id: '9', name: 'Cached' }]),
        set: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      const cached = new ErliOfferManagerAdapter(
        'conn-1',
        ERLI_ADAPTER_KEY,
        httpClient,
        { period: 2, unit: 'day' },
        cache,
      );

      const result = await cached.listDeliveryPriceLists();

      expect(result).toEqual([{ id: '9', name: 'Cached' }]);
      expect(httpClient.get).not.toHaveBeenCalled();
    });
  });

  describe('create body — responsible producer (#1531)', () => {
    it('stamps the operator-selected producer id onto the create body', async () => {
      await adapter.createOffer(createCmd({ overrides: { platformParams: { producer: '42' } } }));

      const body = httpClient.post.mock.calls[0][1] as { producerId?: number };
      expect(body.producerId).toBe(42);
    });

    it('accepts a numeric producer selection', async () => {
      await adapter.createOffer(createCmd({ overrides: { platformParams: { producer: 7 } } }));

      const body = httpClient.post.mock.calls[0][1] as { producerId?: number };
      expect(body.producerId).toBe(7);
    });

    it('omits producerId when no selection is supplied', async () => {
      await adapter.createOffer(createCmd());

      const body = httpClient.post.mock.calls[0][1] as { producerId?: number };
      expect(body.producerId).toBeUndefined();
    });

    it('ignores a blank or non-numeric producer selection', async () => {
      await adapter.createOffer(
        createCmd({ overrides: { platformParams: { producer: '   ' } } }),
      );

      const body = httpClient.post.mock.calls[0][1] as { producerId?: number };
      expect(body.producerId).toBeUndefined();
    });
  });

  describe('create body — delivery price list (#1530)', () => {
    it('stamps the operator-selected deliveryPriceList onto the create body', async () => {
      await adapter.createOffer(
        createCmd({ overrides: { platformParams: { deliveryPriceList: 'Kurier' } } }),
      );

      const body = httpClient.post.mock.calls[0][1] as { deliveryPriceList?: string };
      expect(body.deliveryPriceList).toBe('Kurier');
    });

    it('omits deliveryPriceList when no selection is supplied', async () => {
      await adapter.createOffer(createCmd());

      const body = httpClient.post.mock.calls[0][1] as { deliveryPriceList?: string };
      expect(body.deliveryPriceList).toBeUndefined();
    });

    it('ignores a blank deliveryPriceList selection', async () => {
      await adapter.createOffer(
        createCmd({ overrides: { platformParams: { deliveryPriceList: '   ' } } }),
      );

      const body = httpClient.post.mock.calls[0][1] as { deliveryPriceList?: string };
      expect(body.deliveryPriceList).toBeUndefined();
    });
  });
});
