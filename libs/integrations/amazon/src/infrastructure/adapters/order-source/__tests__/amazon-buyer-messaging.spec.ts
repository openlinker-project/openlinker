import { BuyerMessageRefusedError } from '@openlinker/core/buyer-messages';

import { AmazonApiError } from '../../../../domain/exceptions/amazon-api.error';
import type { AmazonSpApiClient } from '../../../http/amazon-spapi-client';
import { AmazonBuyerMessaging } from '../amazon-buyer-messaging';

const marketplaceOf = (): Promise<string> => Promise.resolve('A1C3SOZRARQ6R3');

describe('AmazonBuyerMessaging', () => {
  it('should offer only the message types Amazon lists for the order, with what each takes', async () => {
    const get = jest.fn().mockResolvedValue({
      data: {
        _links: {
          actions: [
            { name: 'confirmDeliveryDetails' },
            { name: 'warranty' },
            { name: 'getAttributes' },
          ],
        },
      },
    });
    const types = await new AmazonBuyerMessaging(
      { get } as unknown as AmazonSpApiClient,
      marketplaceOf
    ).listOrderMessageTypes({
      externalOrderId: '405-1',
    });
    expect(get).toHaveBeenCalledWith('/messaging/v1/orders/405-1', {
      marketplaceIds: ['A1C3SOZRARQ6R3'],
    });
    expect(types).toEqual([
      {
        id: 'confirmDeliveryDetails',
        text: { maxLength: 2000 },
        files: null,
        needsCoverageDates: false,
      },
      { id: 'warranty', text: null, files: { minCount: 1, maxCount: 5 }, needsCoverageDates: true },
    ]);
  });

  it('should send a text message type', async () => {
    const post = jest.fn().mockResolvedValue({ data: {} });
    await new AmazonBuyerMessaging(
      { post } as unknown as AmazonSpApiClient,
      marketplaceOf
    ).sendOrderMessageType({
      externalOrderId: '405-1',
      typeId: 'confirmDeliveryDetails',
      text: 'Kurier będzie jutro',
      files: [],
      coverage: null,
    });
    expect(post).toHaveBeenCalledWith(
      '/messaging/v1/orders/405-1/messages/confirmDeliveryDetails',
      { text: 'Kurier będzie jutro' },
      { marketplaceIds: ['A1C3SOZRARQ6R3'] }
    );
  });

  it('should refuse a type that needs a file', async () => {
    await expect(
      new AmazonBuyerMessaging({} as AmazonSpApiClient, marketplaceOf).sendOrderMessageType({
        externalOrderId: '405-1',
        typeId: 'invoice',
        text: null,
        files: [],
        coverage: null,
      })
    ).rejects.toBeInstanceOf(BuyerMessageRefusedError);
  });

  it('should pass on Amazon refusing the message', async () => {
    const post = jest
      .fn()
      .mockRejectedValue(
        new AmazonApiError(400, 'InvalidInput', 'Text contains an email address', 'r1')
      );
    await expect(
      new AmazonBuyerMessaging(
        { post } as unknown as AmazonSpApiClient,
        marketplaceOf
      ).sendOrderMessageType({
        externalOrderId: '405-1',
        typeId: 'unexpectedProblem',
        text: 'a@b.pl',
        files: [],
        coverage: null,
      })
    ).rejects.toThrow('Text contains an email address');
  });
});
