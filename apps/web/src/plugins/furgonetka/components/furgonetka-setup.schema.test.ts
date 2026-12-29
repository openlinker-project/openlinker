import { describe, expect, it } from 'vitest';
import { furgonetkaSetupSchema, toStartFurgonetkaOAuthInput } from './furgonetka-setup.schema';

describe('furgonetkaSetupSchema', () => {
  it('should accept the defaults and refuse a company id that is not a whole number', () => {
    expect(
      furgonetkaSetupSchema.safeParse({ environment: 'sandbox', connectionName: '', companyId: '' }).success,
    ).toBe(true);
    expect(
      furgonetkaSetupSchema.safeParse({ environment: 'sandbox', connectionName: '', companyId: '1.5' }).success,
    ).toBe(false);
  });
});

describe('toStartFurgonetkaOAuthInput', () => {
  it('should send only the values the operator gave', () => {
    expect(
      toStartFurgonetkaOAuthInput({ environment: 'production', connectionName: ' ', companyId: '' }, undefined),
    ).toEqual({ environment: 'production' });
  });

  it('should send the name, the company id as a number and the connection being re-authorized', () => {
    expect(
      toStartFurgonetkaOAuthInput(
        { environment: 'sandbox', connectionName: 'Main', companyId: '12' },
        'conn_1',
      ),
    ).toEqual({ environment: 'sandbox', connectionName: 'Main', companyId: 12, connectionId: 'conn_1' });
  });
});
