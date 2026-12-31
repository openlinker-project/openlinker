/**
 * InPost Von Halsky Offer Command Reader - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/http/__tests__
 */
import { caught, ORGANIZATION_ID } from '../../../__tests__/vonhalsky-test.helper';
import { VonHalskyApiException } from '../../../domain/exceptions/vonhalsky-api.exception';
import type { IVonHalskyHttpClient } from '../vonhalsky-http-client.interface';
import { VonHalskyOfferCommandReader } from '../vonhalsky-offer-command.reader';

describe('VonHalskyOfferCommandReader', () => {
  const get = jest.fn();
  const reader = new VonHalskyOfferCommandReader(
    { get } as unknown as IVonHalskyHttpClient,
    ORGANIZATION_ID,
  );

  it('should read the command under the organization', async () => {
    get.mockResolvedValue({ status: 'SUCCESS' });
    await reader.read('command-1');
    expect(get).toHaveBeenCalledWith(
      `/v1/organizations/${ORGANIZATION_ID}/offers/commands/command-1`,
    );
  });

  it.each([
    ['SUCCESS', { status: 'SUCCESS' }, { state: 'finished' }],
    ['PENDING', { status: 'PENDING' }, { state: 'running' }],
    ['an unknown word', { status: 'QUEUED' }, { state: 'running' }],
    ['no body', undefined, { state: 'running' }],
    ['FAILURE without reasons', { status: 'FAILURE' }, { state: 'failed', reasons: [] }],
    [
      'FAILURE with reasons',
      {
        status: 'FAILURE',
        errors: [{ fieldName: 'price', message: 'za niska' }, { message: 'inny' }, null, {}],
      },
      {
        state: 'failed',
        reasons: [
          { field: 'price', message: 'za niska' },
          { field: null, message: 'inny' },
        ],
      },
    ],
  ])('should map %s', async (_name, body, expected) => {
    get.mockResolvedValue(body);
    await expect(reader.read('command-1')).resolves.toEqual(expected);
  });

  it('should report a command InPost no longer knows as expired', async () => {
    get.mockRejectedValue(new VonHalskyApiException(404, 'gone'));
    await expect(reader.read('command-1')).resolves.toEqual({ state: 'expired' });
  });

  it('should let any other failure through', async () => {
    const failure = new VonHalskyApiException(500, 'down');
    get.mockRejectedValue(failure);
    expect(await caught(reader.read('command-1'))).toBe(failure);
  });
});
