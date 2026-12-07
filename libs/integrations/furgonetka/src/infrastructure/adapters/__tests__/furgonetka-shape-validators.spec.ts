/**
 * Furgonetka config + credentials shape validators - unit tests
 */
import { InvalidConnectionConfigException, InvalidCredentialsShapeException } from '@openlinker/core/integrations';

import { FurgonetkaConnectionConfigShapeValidatorAdapter } from '../furgonetka-connection-config-shape-validator.adapter';
import { FurgonetkaConnectionCredentialsShapeValidatorAdapter } from '../furgonetka-connection-credentials-shape-validator.adapter';

const SENDER = {
  name: 'Jan Kowalski',
  street: 'Testowa 1',
  postcode: '00-001',
  city: 'Warszawa',
  countryCode: 'PL',
  email: 'jan@example.com',
  phone: '500600700',
};

async function configIssues(config: Record<string, unknown>): Promise<string[]> {
  const error = await new FurgonetkaConnectionConfigShapeValidatorAdapter('Furgonetka')
    .validate(config)
    .then(() => null, (e: unknown) => e);
  if (error === null) return [];
  expect(error).toBeInstanceOf(InvalidConnectionConfigException);
  return (error as InvalidConnectionConfigException).errors.map((issue) => issue.path);
}

describe('FurgonetkaConnectionConfigShapeValidatorAdapter', () => {
  it('should accept the minimal config and a full one, ignoring host-owned keys', async () => {
    await expect(configIssues({ environment: 'sandbox' })).resolves.toEqual([]);
    await expect(
      configIssues({
        environment: 'production',
        companyId: 524123,
        senderAddress: SENDER,
        codIban: 'PL61109010140000071219812874',
        defaultServices: { kurier: 'dpd', pickup: null },
        rateLimit: { requestsPerMinute: 60 },
        oauthAccountId: '524123',
      }),
    ).resolves.toEqual([]);
  });

  it('should accept null for every optional key', async () => {
    await expect(
      configIssues({ environment: 'sandbox', companyId: null, senderAddress: null, codIban: null, defaultServices: null }),
    ).resolves.toEqual([]);
  });

  it('should name each refused field', async () => {
    await expect(
      configIssues({
        environment: 'staging',
        companyId: -3,
        senderAddress: { ...SENDER, city: '', countryCode: 'pl' },
        codIban: '',
        defaultServices: { kurier: 7 },
      }),
    ).resolves.toEqual([
      'environment',
      'companyId',
      'senderAddress.city',
      'senderAddress.countryCode',
      'codIban',
      'defaultServices.kurier',
    ]);
  });
});

describe('FurgonetkaConnectionCredentialsShapeValidatorAdapter', () => {
  const validator = new FurgonetkaConnectionCredentialsShapeValidatorAdapter('Furgonetka');
  const complete = {
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: '2027-01-06T10:00:00.000Z',
    clientId: 'id',
    clientSecret: 'secret',
  };

  it('should accept the blob the OAuth exchange writes', async () => {
    await expect(validator.validate(complete)).resolves.toBeUndefined();
  });

  it('should refuse a blob without the refresh token or with an unreadable expiry', async () => {
    await expect(validator.validate({ ...complete, refreshToken: ' ' })).rejects.toBeInstanceOf(
      InvalidCredentialsShapeException,
    );
    await expect(validator.validate({ ...complete, expiresAt: 'soon' })).rejects.toThrow(/expiresAt/);
  });
});
