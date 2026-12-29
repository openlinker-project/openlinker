import { describe, expect, it } from 'vitest';
import { RELEASE_STEPS } from '../catalog/release-steps';
import { completedStepItemKeys } from './completed-steps';
import { releaseStepItemKey } from './release-state-merge';

const A = '3f2a1c9e-0000-4000-8000-00000000000a';
const B = '3f2a1c9e-0000-4000-8000-00000000000b';
const UPDATE_KEY = ['connections', 'update'];

function shop(id: string, config: Record<string, unknown>) {
  return { id, platformType: 'prestashop', capabilities: ['OrderProcessorManager'], config };
}

describe('completedStepItemKeys', () => {
  it('should complete the step for the saved connection only when the key changed', () => {
    const keys = completedStepItemKeys(
      {
        mutationKey: UPDATE_KEY,
        variables: {
          connectionId: A,
          input: { config: { fulfilmentOwnedByDestination: true } },
        },
        meta: undefined,
        before: shop(A, { fulfilmentOwnedByDestination: false }),
      },
      RELEASE_STEPS,
      '0.21.0'
    );
    expect(keys).toEqual([releaseStepItemKey('packing-owner', A)]);
    expect(keys).not.toContain(releaseStepItemKey('packing-owner', B));
  });

  it('should not complete after an unrelated save of a connection that already has the key', () => {
    const config = { fulfilmentOwnedByDestination: true, other: 1 };
    const keys = completedStepItemKeys(
      {
        mutationKey: UPDATE_KEY,
        variables: { connectionId: A, input: { config: { ...config, other: 2 } } },
        meta: undefined,
        before: shop(A, config),
      },
      RELEASE_STEPS,
      '0.21.0'
    );
    expect(keys).toEqual([]);
  });

  it('should ignore steps newer than the app version', () => {
    const keys = completedStepItemKeys(
      {
        mutationKey: UPDATE_KEY,
        variables: {
          connectionId: A,
          input: { config: { fulfilmentOwnedByDestination: true } },
        },
        meta: undefined,
        before: shop(A, {}),
      },
      RELEASE_STEPS,
      '0.20.0'
    );
    expect(keys).toEqual([]);
  });
});
