/**
 * Empik setup schema tests
 */
import { describe, expect, it } from 'vitest';
import { empikSetupSchema, toCreateConnectionInput } from './empik-setup.schema';

const base = {
  name: 'Empik',
  apiKey: 'key',
  environment: 'staging' as const,
  shopId: '',
  acceptOrdersAutomatically: false,
  catalogueMode: 'linked' as const,
};

describe('empikSetupSchema', () => {
  it('should accept an empty shop id', () => {
    expect(empikSetupSchema.safeParse(base).success).toBe(true);
  });

  it.each(['0', '-1', '12a', '1.5'])('should refuse the shop id %s', (shopId) => {
    expect(empikSetupSchema.safeParse({ ...base, shopId }).success).toBe(false);
  });

  it('should refuse an environment Empik does not have', () => {
    expect(empikSetupSchema.safeParse({ ...base, environment: 'sandbox' }).success).toBe(false);
  });
});

describe('toCreateConnectionInput', () => {
  it('should send the environment, acceptance off and omit an empty shop id', () => {
    expect(toCreateConnectionInput(base)).toEqual({
      name: 'Empik',
      platformType: 'empik',
      adapterKey: 'empik.mirakl.v1',
      credentials: { apiKey: 'key' },
      config: { environment: 'staging', orderAcceptance: 'off' },
    });
  });

  it('should send automatic acceptance when the seller turned it on', () => {
    expect(
      toCreateConnectionInput({ ...base, acceptOrdersAutomatically: true }).config
    ).toMatchObject({ orderAcceptance: 'auto' });
  });

  it('should persist only an explicit choice of no catalogue', () => {
    expect(toCreateConnectionInput({ ...base, catalogueMode: 'none' }).config).toMatchObject({
      catalogueMode: 'none',
    });
    expect(toCreateConnectionInput(base).config).not.toHaveProperty('catalogueMode');
  });

  it('should send the shop id when one is given', () => {
    expect(toCreateConnectionInput({ ...base, shopId: '6881' }).config).toEqual({
      environment: 'staging',
      orderAcceptance: 'off',
      shopId: '6881',
    });
  });
});
