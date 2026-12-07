/**
 * resolveCarrierHint unit tests (#4496)
 *
 * The hint carries the connection's platformType and, when the shipment knows
 * it, the real carrier-of-record. Without a carrier it must stay exactly
 * `{ platformType }` so own-contract relays are unchanged.
 */
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { LoggerPort } from '@openlinker/shared/logging';
import { resolveCarrierHint } from './resolve-carrier-hint';

describe('resolveCarrierHint', () => {
  const logger: LoggerPort = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  function integrationsFor(platformType: string): IIntegrationsService {
    return {
      getAdapter: jest.fn().mockResolvedValue({ connection: {}, metadata: { platformType } }),
    } as unknown as IIntegrationsService;
  }

  it('should return only the platformType when no carrier is known', async () => {
    const hint = await resolveCarrierHint(integrationsFor('inpost'), 'conn-1', logger);
    expect(hint).toStrictEqual({ platformType: 'inpost' });
  });

  it('should return only the platformType when the carrier is null', async () => {
    const hint = await resolveCarrierHint(integrationsFor('inpost'), 'conn-1', logger, null);
    expect(hint).toStrictEqual({ platformType: 'inpost' });
  });

  it('should carry the carrier-of-record next to a broker platformType', async () => {
    const hint = await resolveCarrierHint(integrationsFor('furgonetka'), 'conn-1', logger, 'ups');
    expect(hint).toStrictEqual({ platformType: 'furgonetka', carrier: 'ups' });
  });

  it('should degrade to undefined when the adapter metadata cannot be read', async () => {
    const integrations = {
      getAdapter: jest.fn().mockRejectedValue(new Error('gone')),
    } as unknown as IIntegrationsService;
    const hint = await resolveCarrierHint(integrations, 'conn-1', logger, 'ups');
    expect(hint).toBeUndefined();
  });
});
