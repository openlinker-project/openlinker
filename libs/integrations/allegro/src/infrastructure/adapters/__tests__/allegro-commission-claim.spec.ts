import { AllegroApiException } from '../../../domain/exceptions/allegro-api.exception';
import type { IAllegroHttpClient } from '../../http/allegro-http-client.interface';
import { claimAllegroCommissionRefund } from '../allegro-commission-claim';

const command = { externalOrderId: 'cf-1', sourceOrderLineId: 'li-1', quantity: 2 };

function client(post: jest.Mock, get: jest.Mock = jest.fn()): IAllegroHttpClient {
  return { post, get } as unknown as IAllegroHttpClient;
}

describe('Allegro commission refund claim', () => {
  it('should file the claim for the line and keep the status Allegro reports verbatim', async () => {
    const post = jest.fn().mockResolvedValue({ data: { id: 'claim-1' } });
    const get = jest.fn().mockResolvedValue({ data: { status: 'IN_PROGRESS' } });

    const result = await claimAllegroCommissionRefund(client(post, get), command);

    expect(post).toHaveBeenCalledWith('/order/refund-claims', {
      lineItem: { id: 'li-1' },
      quantity: 2,
    });
    expect(get).toHaveBeenCalledWith('/order/refund-claims/claim-1');
    expect(result).toEqual({
      outcome: 'filed',
      claimId: 'claim-1',
      status: 'IN_PROGRESS',
      message: null,
    });
  });

  it('should answer already-claimed on ClaimExistsException, not an error', async () => {
    const post = jest
      .fn()
      .mockRejectedValue(
        new AllegroApiException(
          'Unprocessable',
          422,
          '{"errors":[{"code":"ClaimExistsException"}]}',
          '',
          [{ code: 'ClaimExistsException', message: 'Claim exists for line item id li-1.' }]
        )
      );

    expect(await claimAllegroCommissionRefund(client(post), command)).toEqual({
      outcome: 'already-claimed',
      claimId: null,
      status: null,
      message: 'Claim exists for line item id li-1.',
    });
  });

  it('should report another 4xx as a refusal in Allegro words and throw on a 5xx', async () => {
    const refused = jest
      .fn()
      .mockRejectedValue(
        new AllegroApiException('Unprocessable', 422, '', '', [
          { code: 'X', message: 'm', userMessage: 'Termin minął' },
        ])
      );
    expect(await claimAllegroCommissionRefund(client(refused), command)).toMatchObject({
      outcome: 'refused',
      message: 'Termin minął',
    });

    const down = jest.fn().mockRejectedValue(new AllegroApiException('down', 503));
    await expect(claimAllegroCommissionRefund(client(down), command)).rejects.toThrow('down');
  });

  it('should still report filed when only the status read fails', async () => {
    const post = jest.fn().mockResolvedValue({ data: { id: 'claim-2' } });
    const get = jest.fn().mockRejectedValue(new Error('timeout'));

    expect(await claimAllegroCommissionRefund(client(post, get), command)).toEqual({
      outcome: 'filed',
      claimId: 'claim-2',
      status: null,
      message: null,
    });
  });
});
