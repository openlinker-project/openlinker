/**
 * Fulfillment Routing Controller unit tests (#836).
 *
 * Mocks IFulfillmentRoutingService. Covers delegation + DTO mapping, the
 * local routing-error → 400 mapping, and that connection-lifecycle exceptions
 * propagate untouched to the global `ConnectionExceptionFilter` (#1087).
 */

import { BadGatewayException, BadRequestException } from '@nestjs/common';
import {
  type IFulfillmentRoutingService,
  FulfillmentRoutingRule,
  IncompatibleProcessorException,
  DuplicateRoutingRuleException,
  UnknownProviderServiceException,
  ProviderServiceCatalogUnavailableException,
  CarrierDoesNotLinkParcelsException,
} from '@openlinker/core/mappings';
import {
  ConnectionNotFoundException,
  ConnectionDisabledException,
} from '@openlinker/core/identifier-mapping';
import { FulfillmentRoutingController } from './fulfillment-routing.controller';
import { UpsertRoutingRulesDto } from './dto/upsert-routing-rules.dto';

const SOURCE = 'conn-allegro';

function makeRule(): FulfillmentRoutingRule {
  return new FulfillmentRoutingRule(
    'rule-1',
    SOURCE,
    'method-x',
    'ol_managed_carrier',
    'conn-inpost',
    new Date(),
    new Date(),
  );
}

function dto(): UpsertRoutingRulesDto {
  const d = new UpsertRoutingRulesDto();
  d.items = [
    { sourceDeliveryMethodId: 'method-x', processorKind: 'ol_managed_carrier', processorConnectionId: 'conn-inpost' },
  ];
  return d;
}

describe('FulfillmentRoutingController', () => {
  let routing: jest.Mocked<IFulfillmentRoutingService>;
  let controller: FulfillmentRoutingController;

  beforeEach(() => {
    routing = {
      getRules: jest.fn(),
      getRulesOf: jest.fn(),
      getCandidateProcessors: jest.fn(),
      getParcelLink: jest.fn(),
      replaceRules: jest.fn(),
      resolve: jest.fn(),
      resolveBatch: jest.fn(),
    };
    controller = new FulfillmentRoutingController(routing);
  });

  describe('getRules', () => {
    it('should map persisted rules to response DTOs', async () => {
      routing.getRules.mockResolvedValue([makeRule()]);

      const result = await controller.getRules(SOURCE);

      expect(routing.getRules).toHaveBeenCalledWith(SOURCE);
      expect(result).toEqual([
        {
          id: 'rule-1',
          sourceConnectionId: SOURCE,
          sourceDeliveryMethodId: 'method-x',
          processorKind: 'ol_managed_carrier',
          processorConnectionId: 'conn-inpost',
          parcelProfile: null,
          providerServiceId: null,
        },
      ]);
    });

    it('should propagate ConnectionNotFoundException to the global filter (→ 404)', async () => {
      routing.getRules.mockRejectedValue(new ConnectionNotFoundException(SOURCE));

      await expect(controller.getRules(SOURCE)).rejects.toBeInstanceOf(ConnectionNotFoundException);
    });
  });

  describe('getCandidates', () => {
    it('should map candidates to response DTOs', async () => {
      routing.getCandidateProcessors.mockResolvedValue([
        { processorKind: 'omp_fulfilled', processorConnectionId: 'conn-ps' },
      ]);

      const result = await controller.getCandidates(SOURCE);

      expect(result).toEqual([{ processorKind: 'omp_fulfilled', processorConnectionId: 'conn-ps' }]);
    });

    it('should propagate ConnectionNotFoundException to the global filter (→ 404)', async () => {
      routing.getCandidateProcessors.mockRejectedValue(new ConnectionNotFoundException(SOURCE));

      await expect(controller.getCandidates(SOURCE)).rejects.toBeInstanceOf(ConnectionNotFoundException);
    });
  });

  describe('replaceRules', () => {
    it('should delegate and map the result', async () => {
      routing.replaceRules.mockResolvedValue([makeRule()]);

      const result = await controller.replaceRules(SOURCE, dto());

      expect(routing.replaceRules).toHaveBeenCalledWith(SOURCE, dto().items);
      expect(result).toHaveLength(1);
    });

    it('should map UnknownProviderServiceException to 400 (#4497)', async () => {
      routing.replaceRules.mockRejectedValue(
        new UnknownProviderServiceException('method-x', 'conn-broker', 'svc-x', 'not in catalog'),
      );

      await expect(controller.replaceRules(SOURCE, dto())).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should map ProviderServiceCatalogUnavailableException to 502 without echoing the provider', async () => {
      routing.replaceRules.mockRejectedValue(
        new ProviderServiceCatalogUnavailableException('method-x', 'conn-broker', new Error('token refused')),
      );

      const error = await controller.replaceRules(SOURCE, dto()).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadGatewayException);
      expect(JSON.stringify((error as BadGatewayException).getResponse())).not.toContain('token refused');
    });

    it('should round-trip a rule providerServiceId (#4497)', async () => {
      routing.replaceRules.mockResolvedValue([
        new FulfillmentRoutingRule(
          'rule-1',
          SOURCE,
          'method-x',
          'ol_managed_carrier',
          'conn-broker',
          new Date(),
          new Date(),
          null,
          'svc-dpd',
        ),
      ]);
      const body = new UpsertRoutingRulesDto();
      body.items = [
        {
          sourceDeliveryMethodId: 'method-x',
          processorKind: 'ol_managed_carrier',
          processorConnectionId: 'conn-broker',
          providerServiceId: 'svc-dpd',
        },
      ];

      const result = await controller.replaceRules(SOURCE, body);

      expect(routing.replaceRules).toHaveBeenCalledWith(SOURCE, body.items);
      expect(result[0].providerServiceId).toBe('svc-dpd');
    });

    it('should name a carrier that does not link parcels by code (#4739)', async () => {
      routing.replaceRules.mockRejectedValue(new CarrierDoesNotLinkParcelsException('APM', 'conn-dpd'));

      await expect(controller.replaceRules(SOURCE, dto())).rejects.toMatchObject({
        response: {
          statusCode: 400,
          code: 'ROUTING_CARRIER_DOES_NOT_LINK',
          params: { sourceDeliveryMethodId: 'APM', processorConnectionId: 'conn-dpd' },
        },
      });
    });

    it('should map IncompatibleProcessorException to 400', async () => {
      routing.replaceRules.mockRejectedValue(
        new IncompatibleProcessorException('conn-inpost', 'ol_managed_carrier', 'nope'),
      );

      await expect(controller.replaceRules(SOURCE, dto())).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should name an incompatible processor by code, without the reason sentence (#3865)', async () => {
      routing.replaceRules.mockRejectedValue(
        new IncompatibleProcessorException('conn-inpost', 'ol_managed_carrier', 'nope'),
      );

      await expect(controller.replaceRules(SOURCE, dto())).rejects.toMatchObject({
        response: {
          statusCode: 400,
          code: 'ROUTING_PROCESSOR_INCOMPATIBLE',
          params: { processorConnectionId: 'conn-inpost', processorKind: 'ol_managed_carrier' },
        },
      });
    });

    it('should map DuplicateRoutingRuleException to 400', async () => {

      routing.replaceRules.mockRejectedValue(new DuplicateRoutingRuleException('method-x'));

      await expect(controller.replaceRules(SOURCE, dto())).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should propagate ConnectionDisabledException to the global filter (→ 409)', async () => {
      routing.replaceRules.mockRejectedValue(new ConnectionDisabledException('conn-inpost'));

      await expect(controller.replaceRules(SOURCE, dto())).rejects.toBeInstanceOf(ConnectionDisabledException);
    });

    it('should propagate ConnectionNotFoundException to the global filter (→ 404)', async () => {
      routing.replaceRules.mockRejectedValue(new ConnectionNotFoundException(SOURCE));

      await expect(controller.replaceRules(SOURCE, dto())).rejects.toBeInstanceOf(ConnectionNotFoundException);
    });
  });
});
