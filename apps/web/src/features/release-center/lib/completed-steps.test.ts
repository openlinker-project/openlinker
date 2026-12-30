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

  describe('prestashop-variant-permissions', () => {
    const publisher = {
      id: A,
      platformType: 'prestashop',
      capabilities: ['ProductPublisher'],
      config: {},
    };
    const tested = (result: unknown, before = publisher): string[] =>
      completedStepItemKeys(
        { mutationKey: ['connections', 'test'], variables: A, meta: undefined, before, result },
        RELEASE_STEPS,
        '0.26.0'
      );

    it('should complete when the test passes and no permission is missing', () => {
      expect(tested({ success: true, permissions: { missing: [] } })).toEqual([
        releaseStepItemKey('prestashop-variant-permissions', A),
      ]);
    });

    it.each([
      ['a permission is missing', { success: false, permissions: { missing: [{}] } }],
      ['the test failed', { success: false, permissions: { missing: [] } }],
      ['the test checked no permissions', { success: true }],
    ])('should stay open when %s', (_case, result) => {
      expect(tested(result)).toEqual([]);
    });

    it('should not apply to a connection that publishes no products', () => {
      const passed = { success: true, permissions: { missing: [] } };
      expect(tested(passed, { ...publisher, capabilities: ['ProductMaster'] })).toEqual([]);
      expect(tested(passed, { ...publisher, platformType: 'woocommerce' })).toEqual([]);
    });
  });
});
