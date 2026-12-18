/**
 * DHL Connection Config Shape Validator - unit tests
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters/__tests__
 */
import { InvalidConnectionConfigException } from '@openlinker/core/integrations';
import { DhlConnectionConfigShapeValidatorAdapter } from '../dhl-connection-config-shape-validator.adapter';

const VALID = {
  environment: 'sandbox',
  accountNumber: '6000000',
  senderAddress: {
    company: 'OpenLinker Test',
    street: 'Osmańska',
    houseNumber: '2',
    city: 'Warszawa',
    postalCode: '02-495',
    phone: '500600700',
  },
};

async function issuesFor(config: Record<string, unknown>): Promise<string[]> {
  try {
    await new DhlConnectionConfigShapeValidatorAdapter().validate(config);
    return [];
  } catch (error) {
    expect(error).toBeInstanceOf(InvalidConnectionConfigException);
    return (error as InvalidConnectionConfigException).errors.map((e) => e.path);
  }
}

describe('DhlConnectionConfigShapeValidatorAdapter', () => {
  it('should accept a valid config, with or without a label type and extra keys', async () => {
    expect(await issuesFor(VALID)).toEqual([]);
    expect(await issuesFor({ ...VALID, labelType: 'ZBLP', rateLimit: { enabled: false } })).toEqual([]);
  });

  it('should reject an unknown environment and a non-7-digit SAP with field-level issues', async () => {
    const paths = await issuesFor({ ...VALID, environment: 'staging', accountNumber: '123' });
    expect(paths).toEqual(expect.arrayContaining(['environment', 'accountNumber']));
  });

  it('should reject a bad sender postcode and a missing sender phone', async () => {
    const paths = await issuesFor({
      ...VALID,
      senderAddress: { ...VALID.senderAddress, postalCode: '2495', phone: undefined },
    });
    expect(paths).toEqual(expect.arrayContaining(['senderAddress.postalCode', 'senderAddress.phone']));
  });

  it('should reject an unsupported label type and a missing sender', async () => {
    const paths = await issuesFor({ environment: 'production', accountNumber: '6000000', labelType: 'QR' });
    expect(paths).toEqual(expect.arrayContaining(['labelType', 'senderAddress']));
  });
});
