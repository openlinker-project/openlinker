/**
 * Order Cancel Preflight Service Tests
 *
 * @module libs/core/src/orders/application/services
 */
import {
  ConnectionDisabledException,
  ConnectionNotFoundException,
} from '@openlinker/core/identifier-mapping';
import {
  AdapterNotFoundException,
  CapabilityNotEnabledException,
  CredentialNotFoundException,
  CredentialUnreadableException,
} from '@openlinker/core/integrations';

import { ORDER_CANCEL_PREFLIGHT_CAPABILITY } from '../../../domain/ports/capabilities/order-cancel-preflight.capability';
import {
  ORDER_CANCEL_PREFLIGHT_BUDGET_MS,
  OrderCancelPreflightService,
} from '../order-cancel-preflight.service';

const SOURCE = 'conn-source';
const INPUT = { internalOrderId: 'ol_order_1', sourceConnectionId: SOURCE };
const CHANNEL = 'Test Channel';

describe('OrderCancelPreflightService', () => {
  let connections: { get: jest.Mock };
  let integrations: { resolveAdapterMetadata: jest.Mock; getCapabilityAdapter: jest.Mock };
  let identifierMapping: { getExternalIds: jest.Mock };
  let authFailures: { isCredentialRejected: jest.Mock };
  let checkOrderCancel: jest.Mock;
  let service: OrderCancelPreflightService;

  function declare(capabilities: string[], displayName: string | undefined = CHANNEL): void {
    integrations.resolveAdapterMetadata.mockResolvedValue({
      supportedCapabilities: capabilities,
      displayName,
    });
  }

  beforeEach(() => {
    checkOrderCancel = jest.fn().mockResolvedValue({ allowed: true });
    connections = {
      get: jest.fn().mockResolvedValue({
        id: SOURCE,
        name: 'My store',
        platformType: 'test',
        adapterKey: 'test.v1',
      }),
    };
    integrations = {
      resolveAdapterMetadata: jest.fn(),
      getCapabilityAdapter: jest.fn().mockResolvedValue({ checkOrderCancel }),
    };
    identifierMapping = {
      getExternalIds: jest.fn().mockResolvedValue([
        { connectionId: 'conn-shop', externalId: 'shop-9' },
        { connectionId: SOURCE, externalId: 'ext-1' },
      ]),
    };
    authFailures = { isCredentialRejected: jest.fn().mockReturnValue(false) };
    declare(['OrderSource', ORDER_CANCEL_PREFLIGHT_CAPABILITY]);
    service = new OrderCancelPreflightService(
      connections as never,
      integrations as never,
      identifierMapping as never,
      authFailures
    );
  });

  describe('when the source declares no cancel rule', () => {
    it('should allow the cancel without building an adapter', async () => {
      declare(['OrderSource', 'OrderStatusWriteback']);

      expect(await service.check(INPUT)).toEqual({ status: 'allowed' });
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(identifierMapping.getExternalIds).not.toHaveBeenCalled();
    });

    it('should allow the cancel when the connection no longer exists', async () => {
      connections.get.mockRejectedValue(new ConnectionNotFoundException(SOURCE));

      expect(await service.check(INPUT)).toEqual({ status: 'allowed' });
    });

    it('should allow the cancel when the adapter is not installed', async () => {
      integrations.resolveAdapterMetadata.mockRejectedValue(new AdapterNotFoundException('test.v1'));

      expect(await service.check(INPUT)).toEqual({ status: 'allowed' });
    });
  });

  it('should not read an unexpected lookup failure as "no rule"', async () => {
    connections.get.mockRejectedValue(new Error('database is down'));

    await expect(service.check(INPUT)).rejects.toThrow('database is down');
  });

  describe('when the source declares a cancel rule', () => {
    it('should ask about the order by the id the SOURCE knows', async () => {
      expect(await service.check(INPUT)).toEqual({ status: 'allowed' });
      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith(SOURCE, 'OrderSource');
      expect(checkOrderCancel).toHaveBeenCalledWith({ externalOrderId: 'ext-1' });
    });

    it.each(['refund-required', 'refund-in-progress'])(
      'should report %s with the name of the channel',
      async (reason) => {
        checkOrderCancel.mockResolvedValue({ allowed: false, reason });

        expect(await service.check(INPUT)).toEqual({
          status: 'blocked',
          reason,
          channelName: CHANNEL,
        });
      }
    );

    it('should name the connection when the manifest has no display name', async () => {
      integrations.resolveAdapterMetadata.mockResolvedValue({
        supportedCapabilities: [ORDER_CANCEL_PREFLIGHT_CAPABILITY],
      });
      checkOrderCancel.mockResolvedValue({ allowed: false, reason: 'refund-required' });

      expect(await service.check(INPUT)).toMatchObject({ channelName: 'My store' });
    });
  });

  describe('when a declared rule cannot be read', () => {
    const UNKNOWN = { status: 'unknown', channelName: CHANNEL };

    it('should answer unknown when the channel throws', async () => {
      checkOrderCancel.mockRejectedValue(new Error('503'));

      expect(await service.check(INPUT)).toEqual(UNKNOWN);
    });

    it('should answer unknown when the adapter cannot be built', async () => {
      integrations.getCapabilityAdapter.mockRejectedValue(new Error('factory failed'));

      expect(await service.check(INPUT)).toEqual(UNKNOWN);
    });

    it.each([
      ['the connection is off', new ConnectionDisabledException(SOURCE)],
      ['Order source is off', new CapabilityNotEnabledException(SOURCE, 'test.v1', 'OrderSource')],
      ['the credentials are gone', new CredentialNotFoundException('db:1')],
      ['the credentials cannot be read', new CredentialUnreadableException('db:1', 'bad key')],
    ])('should answer not-ready when %s', async (_name, error) => {
      integrations.getCapabilityAdapter.mockRejectedValue(error);

      expect(await service.check(INPUT)).toEqual({ status: 'not-ready', channelName: CHANNEL });
    });

    it('should answer not-ready when the channel refuses the keys', async () => {
      const refused = new Error('401');
      checkOrderCancel.mockRejectedValue(refused);
      authFailures.isCredentialRejected.mockReturnValue(true);

      expect(await service.check(INPUT)).toEqual({ status: 'not-ready', channelName: CHANNEL });
      expect(authFailures.isCredentialRejected).toHaveBeenCalledWith(refused);
    });

    it('should answer unknown when the adapter does not implement what it declares', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue({});

      expect(await service.check(INPUT)).toEqual(UNKNOWN);
    });

    it('should answer unknown when the order has no id on the source', async () => {
      identifierMapping.getExternalIds.mockResolvedValue([
        { connectionId: 'conn-shop', externalId: 'shop-9' },
      ]);

      expect(await service.check(INPUT)).toEqual(UNKNOWN);
      expect(checkOrderCancel).not.toHaveBeenCalled();
    });

    it.each([
      [undefined],
      [null],
      [true],
      [{}],
      [{ allowed: 'yes' }],
      [{ allowed: false }],
      [{ allowed: false, reason: 'a-newer-reason' }],
    ])('should answer unknown for the unreadable answer %j', async (answer) => {
      checkOrderCancel.mockResolvedValue(answer);

      expect(await service.check(INPUT)).toEqual(UNKNOWN);
    });

    it('should stop waiting for a silent channel when the budget runs out', async () => {
      jest.useFakeTimers();
      try {
        checkOrderCancel.mockReturnValue(new Promise(() => undefined));
        const pending = service.check(INPUT);

        await jest.advanceTimersByTimeAsync(ORDER_CANCEL_PREFLIGHT_BUDGET_MS);

        expect(await pending).toEqual(UNKNOWN);
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
