import type { Connection } from '@openlinker/core/identifier-mapping';
import type { ConnectionTestResult } from '@openlinker/core/integrations';

import { TOKEN, baseConnection, fakeBase } from '../../../__tests__/baselinker-test-data';
import { BaselinkerConnectionTesterAdapter } from '../baselinker-connection-tester.adapter';

const catalogue = {
  inventory_id: 307,
  name: 'Domyślny',
  languages: ['pl'],
  price_groups: [105],
  warehouses: ['bl_206'],
};

function run(
  answer: object = { inventories: [catalogue] },
  connection: Connection = baseConnection(),
  fetch: jest.Mock = fakeBase({ getInventories: answer }).fetch,
): Promise<ConnectionTestResult> {
  return new BaselinkerConnectionTesterAdapter({
    forConnection: () => fetch,
    evict: jest.fn(),
  }).test(connection, { get: jest.fn().mockResolvedValue({ token: TOKEN }) });
}

describe('BaselinkerConnectionTesterAdapter', () => {
  it('should pass when the token, catalogue, price group and language are all there', async () => {
    expect(await run()).toMatchObject({ success: true, outcome: 'ok' });
  });

  it('should pass with a warehouse the catalogue uses', async () => {
    const config = { inventoryId: 307, priceGroupId: 105, warehouseId: 'bl_206' };

    expect(await run(undefined, baseConnection({ config }))).toMatchObject({ success: true });
  });

  it('should name a rejected token clearly and never echo it', async () => {
    const result = await run({ status: 'ERROR', error_code: 'ERROR_BAD_TOKEN' });

    expect(result).toMatchObject({ success: false, outcome: 'unauthorized' });
    expect(result.message).toContain('Base rejected the API token');
    expect(result.message).not.toContain(TOKEN);
  });

  it('should name a blocked account apart from a wrong token and a request limit', async () => {
    const result = await run({
      status: 'ERROR',
      error_code: 'ERROR_USER_ACCOUNT_BLOCKED',
      error_message: 'The account related to provided token is blocked',
    });

    expect(result).toMatchObject({ success: false, outcome: 'account-blocked' });
    expect(result.message).toContain('Unblock it in the Base panel');
  });

  it.each([
    ['a catalogue that is gone', { inventoryId: 1, priceGroupId: 105 }, 'no catalogue with id 1'],
    ['a price group the catalogue does not use', { inventoryId: 307, priceGroupId: 9 }, 'Price group 9'],
    ['a language it does not have', { inventoryId: 307, priceGroupId: 105, language: 'de' }, 'no language "de"'],
    ['a warehouse it does not use', { inventoryId: 307, priceGroupId: 105, warehouseId: 'bl_9' }, 'no warehouse "bl_9"'],
    ['an unusable config', {}, 'inventoryId'],
  ])('should report %s as a configuration problem', async (_case, config, text) => {
    const result = await run(undefined, baseConnection({ config }));

    expect(result).toMatchObject({ success: false, outcome: 'misconfigured' });
    expect(result.message).toContain(text);
  });

  it('should report an unreachable Base and a connection without credentials', async () => {
    const down = jest.fn().mockRejectedValue(new Error('ENOTFOUND'));

    expect(await run(undefined, baseConnection(), down)).toMatchObject({ outcome: 'unreachable' });
    expect(await run(undefined, baseConnection({ credentialsRef: '' }))).toMatchObject({
      outcome: 'misconfigured',
    });
  });
});
