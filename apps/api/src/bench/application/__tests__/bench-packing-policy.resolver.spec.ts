/**
 * Bench Packing Policy Resolver (#4394)
 *
 * @module apps/api/src/bench/application/__tests__
 */
import type { IIntegrationsService } from '@openlinker/core/integrations';

import { BenchPackingPolicyResolver } from '../services/bench-packing-policy.resolver';

function build(getAdapter: jest.Mock): BenchPackingPolicyResolver {
  return new BenchPackingPolicyResolver({ getAdapter } as unknown as IIntegrationsService);
}

describe('BenchPackingPolicyResolver', () => {
  it('should read the policy and the label-at-acceptance flag off the holder connection', async () => {
    const getAdapter = jest.fn().mockResolvedValue({
      connection: {
        config: {
          packPolicy: { doneCheck: 'none', afterDone: 'nextMine', shelf: 'report' },
          autoDispatch: { enabled: true, parcelTemplate: 'small', defaultWeightGrams: 400 },
        },
      },
    });

    const result = await build(getAdapter).resolve('work-1', 'conn-1');

    expect(getAdapter).toHaveBeenCalledWith('conn-1');
    // Exactly these keys: no connection id, no autoDispatch size or weight.
    expect(result).toEqual({
      doneCheck: 'none',
      afterDone: 'nextMine',
      shelf: 'report',
      labelAtAcceptance: true,
    });
  });

  it('should answer the defaults when the connection has no packPolicy', async () => {
    const getAdapter = jest.fn().mockResolvedValue({ connection: { config: {} } });

    expect(await build(getAdapter).resolve('work-1', 'conn-1')).toEqual({
      doneCheck: 'printed',
      afterDone: 'stay',
      shelf: 'hold',
      labelAtAcceptance: false,
    });
  });

  it('should degrade to the defaults when the connection cannot be read', async () => {
    const getAdapter = jest.fn().mockRejectedValue(new Error('gone'));

    expect(await build(getAdapter).resolve('work-1', 'conn-1')).toEqual({
      doneCheck: 'printed',
      afterDone: 'stay',
      shelf: 'hold',
      labelAtAcceptance: false,
    });
  });

  it('should answer the defaults without a read when the work has no holder', async () => {
    const getAdapter = jest.fn();

    const result = await build(getAdapter).resolve('work-1', null);

    expect(getAdapter).not.toHaveBeenCalled();
    expect(result.labelAtAcceptance).toBe(false);
  });
});
