import {
  ConnectionsOfDifferentSalesSpacesError,
  SalesSpaceScope,
  type ISalesSpacesService,
  type ISalesSpaceScopeService,
} from '@openlinker/core/sales-spaces';
import {
  ConnectionNotFoundException,
  type Connection,
  type ConnectionPort,
} from '@openlinker/core/identifier-mapping';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IFulfillmentRoutingService } from '@openlinker/core/mappings';
import type {
  IOrderProvisioningResumeService,
  ISalesDocumentRuleReevaluationService,
} from '@openlinker/core/orders';
import type { ISalesDocumentRulesService } from '@openlinker/core/sales-documents';
import type { ServiceChoicesInput } from '../interfaces/service-choices.service.interface';
import { ServiceChoicesService } from './service-choices.service';

const connection = (
  id: string,
  enabledCapabilities: string[],
  over: Partial<Connection> = {}
): Connection =>
  ({
    id,
    name: id,
    platformType: id,
    status: 'active',
    config: {},
    enabledCapabilities,
    salesSpaceId: 'sales-space-1',
    ...over,
  }) as Connection;

const allegro = (over: Partial<Connection> = {}): Connection =>
  connection('allegro', ['OrderSource', 'OfferManager'], over);
const shop = (over: Partial<Connection> = {}): Connection =>
  connection('shop', ['ProductMaster', 'OrderProcessorManager'], over);
const inpost = (over: Partial<Connection> = {}): Connection =>
  connection('inpost', ['ShippingProviderManager'], over);
const infakt = (): Connection => connection('infakt', ['Invoicing']);
const eparagony = (): Connection => connection('eparagony', ['Fiscalization']);

interface Setup {
  all: Connection[];
  carrierChoice?: boolean;
  countries?: unknown[];
  shippingRules?: unknown[];
  salesSpace?: { skippedSteps?: string[]; setupPlan?: { marketplaceLabels: boolean } };
}

function setup({
  all,
  carrierChoice = true,
  countries = [],
  shippingRules = [],
  salesSpace = {},
}: Setup) {
  const update = jest.fn().mockResolvedValue(undefined);
  const assertMayWorkTogether = jest.fn().mockResolvedValue(undefined);
  const resume = jest.fn().mockResolvedValue(undefined);
  const reevaluate = jest.fn().mockResolvedValue(undefined);
  const service = new ServiceChoicesService(
    {
      get: (id: string) => {
        const found = all.find((c) => c.id === id);
        return found ? Promise.resolve(found) : Promise.reject(new ConnectionNotFoundException(id));
      },
      list: (filters?: { status?: string }) =>
        Promise.resolve(all.filter((c) => !filters?.status || c.status === filters.status)),
      update,
    } as unknown as ConnectionPort,
    {
      resolveAdapterMetadata: () => Promise.resolve({ carrierChoice }),
    } as unknown as IIntegrationsService,
    {
      list: () =>
        Promise.resolve([
          { id: 'sales-space-1', skippedSteps: [], setupPlan: null, ...salesSpace },
        ]),
    } as unknown as ISalesSpacesService,
    {
      assertMayWorkTogether,
      forConnection: (id: string) =>
        Promise.resolve(
          new SalesSpaceScope(all.find((c) => c.id === id) ?? null, false, new Set())
        ),
      forConnections: (ids: readonly string[]) =>
        Promise.resolve(
          new Map(
            ids.map((id) => [
              id,
              new SalesSpaceScope(all.find((c) => c.id === id) ?? null, false, new Set()),
            ])
          )
        ),
    } as unknown as ISalesSpaceScopeService,
    { getRules: () => Promise.resolve(shippingRules) } as unknown as IFulfillmentRoutingService,
    {
      listConfiguredCountries: () => Promise.resolve(countries),
    } as unknown as ISalesDocumentRulesService,
    { resumeOrdersAwaitingShop: resume } as unknown as IOrderProvisioningResumeService,
    { requestAccountReevaluation: reevaluate } as unknown as ISalesDocumentRuleReevaluationService
  );
  return { service, update, assertMayWorkTogether, resume, reevaluate };
}

describe('ServiceChoicesService', () => {
  describe('choose', () => {
    it.each<[string, ServiceChoicesInput, Partial<Setup>?]>([
      ['a shop that keeps no products', { shop: 'inpost' }],
      ['a carrier that is none', { locker: 'shop' }],
      ['a courier that is none', { courier: 'infakt' }],
      ['an issuer of invoices that is none', { invoice: 'eparagony' }],
      ['an issuer of receipts that is none', { receipt: 'infakt' }],
      ['the account itself', { shop: 'allegro' }],
      ['a connection that does not exist', { shop: 'gone' }],
      [
        'a disabled connection',
        { courier: 'inpost' },
        { all: [allegro(), inpost({ status: 'disabled' })] },
      ],
      [
        'an archived connection',
        { courier: 'inpost' },
        { all: [allegro(), inpost({ status: 'archived' })] },
      ],
      ['its own labels when it sells none', { locker: 'self' }],
      [
        'a carrier when its parcels leave from its own panel',
        { courier: 'inpost' },
        { carrierChoice: false },
      ],
    ])('should refuse %s and save nothing', async (_name, input, given = {}) => {
      const { service, update } = setup({
        all: [allegro(), shop(), inpost(), infakt(), eparagony()],
        ...given,
      });
      await expect(service.choose('allegro', input)).rejects.toMatchObject({
        response: { code: 'CONNECTION_CONFIG_INVALID', params: { field: Object.keys(input)[0] } },
      });
      expect(update).not.toHaveBeenCalled();
    });

    it('should refuse a connection that is not a sales account, and one that does not exist', async () => {
      const { service } = setup({ all: [inpost()] });
      await expect(service.choose('inpost', {})).rejects.toMatchObject({
        response: { code: 'CONNECTION_CONFIG_INVALID' },
      });
      await expect(service.choose('gone', {})).rejects.toMatchObject({
        response: { code: 'CONNECTION_NOT_FOUND' },
      });
    });

    it('should save nothing when the chosen connection belongs to another sales space', async () => {
      const { service, update, assertMayWorkTogether } = setup({ all: [allegro(), inpost()] });
      assertMayWorkTogether.mockRejectedValue(
        new ConnectionsOfDifferentSalesSpacesError(allegro(), inpost())
      );
      await expect(service.choose('allegro', { courier: 'inpost' })).rejects.toBeInstanceOf(
        ConnectionsOfDifferentSalesSpacesError
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('should save every choice in one write and keep the ones that were not named', async () => {
      const { service, update, resume, reevaluate } = setup({
        all: [
          allegro({ config: { serviceChoices: { locker: 'inpost' }, catalogueMode: 'none' } }),
          shop(),
          infakt(),
        ],
      });
      await service.choose('allegro', { shop: 'shop', courier: 'none', invoice: 'infakt' });
      expect(update.mock.calls).toEqual([
        [
          'allegro',
          {
            configPatch: {
              masterCatalogConnectionId: 'shop',
              orderDestination: 'one-shop',
              catalogueMode: 'linked',
              serviceChoices: { locker: 'inpost', courier: 'none', invoice: 'infakt' },
            },
          },
        ],
      ]);
      expect(resume).toHaveBeenCalledWith('allegro');
      expect(reevaluate).toHaveBeenCalledWith('allegro');
    });

    it.each<[string, Setup['all'], ServiceChoicesInput, Record<string, unknown>]>([
      [
        'keep sending to the other shop when a source of products is picked',
        [allegro(), shop(), shop({ id: 'shop-2' })],
        { shop: 'shop' },
        { masterCatalogConnectionId: 'shop' },
      ],
      [
        'count a program that takes orders as another shop',
        [allegro(), shop(), connection('subiekt', ['OrderProcessorManager', 'Invoicing'])],
        { shop: 'shop' },
        { masterCatalogConnectionId: 'shop' },
      ],
      [
        'keep sending to a shop that is switched off for now',
        [allegro(), shop(), shop({ id: 'shop-2', status: 'disabled' })],
        { shop: 'shop' },
        { masterCatalogConnectionId: 'shop' },
      ],
      [
        'send to one shop when asked to',
        [allegro(), shop(), shop({ id: 'shop-2' })],
        { onlyToShop: true },
        { orderDestination: 'one-shop' },
      ],
      [
        'send to every shop again when asked to',
        [allegro({ config: { orderDestination: 'one-shop' } }), shop(), shop({ id: 'shop-2' })],
        { onlyToShop: false },
        { orderDestination: null },
      ],
      [
        'send to the picked shop after "no shop"',
        [allegro({ config: { orderDestination: 'none' } }), shop(), shop({ id: 'shop-2' })],
        { shop: 'shop' },
        { masterCatalogConnectionId: 'shop', orderDestination: 'one-shop' },
      ],
    ])('should %s', async (_name, all, input, configPatch) => {
      const { service, update } = setup({ all });
      await service.choose('allegro', input);
      expect(update).toHaveBeenCalledWith('allegro', { configPatch });
    });

    it('should save that the account works without a shop', async () => {
      const { service, update, reevaluate } = setup({ all: [allegro()] });
      await service.choose('allegro', { shop: 'none' });
      expect(update).toHaveBeenCalledWith('allegro', {
        configPatch: { masterCatalogConnectionId: '', orderDestination: 'none' },
      });
      expect(reevaluate).not.toHaveBeenCalled();
    });

    it('should keep the saved choice when the waiting orders could not be driven', async () => {
      const { service, update, resume } = setup({ all: [allegro(), shop()] });
      resume.mockRejectedValue(new Error('down'));
      await expect(service.choose('allegro', { shop: 'shop' })).resolves.toBeUndefined();
      expect(update).toHaveBeenCalledTimes(1);
    });
  });

  describe('settleOnlyCandidates', () => {
    const settled = async (given: Setup, connectionId: string): Promise<unknown[]> => {
      const { service, update } = setup(given);
      await service.settleOnlyCandidates(connectionId);
      return update.mock.calls.map(([id, { configPatch }]: [string, { configPatch: unknown }]) => [
        id,
        configPatch,
      ]);
    };

    it('should fill what has only one answer', async () => {
      const all = [allegro(), shop(), inpost(), infakt(), eparagony()];
      expect(await settled({ all }, 'allegro')).toEqual([
        [
          'allegro',
          {
            masterCatalogConnectionId: 'shop',
            serviceChoices: {
              locker: 'inpost',
              courier: 'inpost',
              invoice: 'infakt',
              receipt: 'eparagony',
            },
          },
        ],
      ]);
    });

    it.each<[string, Setup, string]>([
      [
        'there are two answers',
        { all: [allegro(), inpost(), inpost({ id: 'inpost-2' })] },
        'allegro',
      ],
      [
        'the new connection has nothing to do with it',
        { all: [allegro(), inpost(), infakt()], countries: ['PL'] },
        'infakt',
      ],
      [
        'the connection is not active',
        { all: [allegro(), inpost({ status: 'disabled' })] },
        'inpost',
      ],
      [
        'shipping rules already decide',
        { all: [allegro(), inpost()], shippingRules: [{}] },
        'inpost',
      ],
      [
        'the marketplace does not let it choose',
        { all: [allegro(), inpost()], carrierChoice: false },
        'inpost',
      ],
      [
        'the answer was given before',
        { all: [allegro({ config: { serviceChoices: { courier: 'none' } } }), inpost()] },
        'inpost',
      ],
    ])('should change nothing when %s', async (_name, given, connectionId) => {
      expect(await settled(given, connectionId)).toEqual([]);
    });

    it('should use the labels of the marketplace when the guide said so', async () => {
      const own = connection('allegro', ['OrderSource', 'OfferManager', 'ShippingProviderManager']);
      const calls = await settled(
        { all: [own, inpost()], salesSpace: { setupPlan: { marketplaceLabels: true } } },
        'allegro'
      );
      expect(calls).toEqual([['allegro', { serviceChoices: { locker: 'self', courier: 'self' } }]]);
    });

    it('should sell without a catalogue when the guide skipped products', async () => {
      expect(
        await settled({ all: [allegro()], salesSpace: { skippedSteps: ['products'] } }, 'allegro')
      ).toEqual([['allegro', { catalogueMode: 'none' }]]);
    });

    it('should never fail the connection it runs after', async () => {
      const { service, update } = setup({ all: [allegro(), inpost()] });
      update.mockRejectedValue(new Error('down'));
      await expect(service.settleOnlyCandidates('inpost')).resolves.toBeUndefined();
    });
  });
});
