/**
 * Furgonetka connection-config contribution tests (#4501)
 *
 * @module plugins/furgonetka
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { furgonetkaConnectionConfig } from './furgonetka-connection-config';

const { readConfigToForm, applyToConfig, schemaShape, superRefine } = furgonetkaConnectionConfig;

const schema = z.object(schemaShape).superRefine((values, ctx) => superRefine?.(values, ctx));

const SENDER = {
  furgonetkaSenderStreet: 'Prosta 1',
  furgonetkaSenderPostcode: '00-001',
  furgonetkaSenderCity: 'Warszawa',
  furgonetkaSenderCountryCode: 'pl',
  furgonetkaSenderEmail: 'shop@example.com',
  furgonetkaSenderPhone: '+48111222333',
};

describe('furgonetkaConnectionConfig', () => {
  it('should read every key back as a form string', () => {
    expect(
      readConfigToForm({
        environment: 'sandbox',
        companyId: 42,
        codIban: 'PL61109010140000071219812874',
        senderAddress: { name: 'Jan', street: 'Prosta 1', countryCode: 'PL' },
        defaultServices: { kurier: 'dpd', pickup: null },
      }),
    ).toEqual({
      furgonetkaCompanyId: '42',
      furgonetkaCodIban: 'PL61109010140000071219812874',
      furgonetkaDefaultCourierService: 'dpd',
      furgonetkaDefaultPickupService: '',
      furgonetkaSenderName: 'Jan',
      furgonetkaSenderCompany: '',
      furgonetkaSenderStreet: 'Prosta 1',
      furgonetkaSenderPostcode: '',
      furgonetkaSenderCity: '',
      furgonetkaSenderCountryCode: 'PL',
      furgonetkaSenderEmail: '',
      furgonetkaSenderPhone: '',
    });
  });

  it('should write the typed values and keep unrelated keys', () => {
    const config = { environment: 'production', oauthAccountId: 'acc-1' };
    const next = applyToConfig(config, {
      furgonetkaCompanyId: ' 7 ',
      furgonetkaCodIban: ' PL61 ',
      furgonetkaDefaultCourierService: 'ups',
      ...SENDER,
    });
    expect(next).toEqual({
      environment: 'production',
      oauthAccountId: 'acc-1',
      companyId: 7,
      codIban: 'PL61',
      defaultServices: { kurier: 'ups' },
      senderAddress: {
        street: 'Prosta 1',
        postcode: '00-001',
        city: 'Warszawa',
        countryCode: 'PL',
        email: 'shop@example.com',
        phone: '+48111222333',
      },
    });
  });

  it('should merge one sender part into the stored address', () => {
    const next = applyToConfig(
      { senderAddress: { street: 'Prosta 1', city: 'Warszawa' } },
      { furgonetkaSenderCity: 'Kraków' },
    );
    expect(next.senderAddress).toEqual({ street: 'Prosta 1', city: 'Kraków' });
  });

  it('should write null, not delete, when fields are cleared', () => {
    const next = applyToConfig(
      {
        companyId: 7,
        codIban: 'PL61',
        senderAddress: { street: 'Prosta 1' },
        defaultServices: { kurier: 'dpd', pickup: null },
      },
      {
        furgonetkaCompanyId: '',
        furgonetkaCodIban: '',
        furgonetkaSenderStreet: '',
        furgonetkaDefaultCourierService: '',
      },
    );
    expect(next).toEqual({ companyId: null, codIban: null, senderAddress: null, defaultServices: null });
  });

  it('should leave the config alone for a patch that names no Furgonetka field', () => {
    const config = { environment: 'sandbox', senderAddress: { street: 'Prosta 1' } };
    expect(applyToConfig(config, { name: 'x' })).toEqual(config);
  });

  it('should accept an empty form and a complete sender address', () => {
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse(SENDER).success).toBe(true);
  });

  it('should name each missing part of a partly filled sender address', () => {
    const result = schema.safeParse({ furgonetkaSenderStreet: 'Prosta 1' });
    expect(result.success).toBe(false);
    const paths = result.error?.issues.map((issue) => issue.path.join('.')) ?? [];
    expect(paths).toEqual(
      expect.arrayContaining([
        'furgonetkaSenderPostcode',
        'furgonetkaSenderCity',
        'furgonetkaSenderCountryCode',
        'furgonetkaSenderEmail',
        'furgonetkaSenderPhone',
      ]),
    );
    expect(paths).not.toContain('furgonetkaSenderName');
  });

  it('should refuse a company id that is not a positive whole number', () => {
    expect(schema.safeParse({ furgonetkaCompanyId: '0' }).success).toBe(false);
    expect(schema.safeParse({ furgonetkaCompanyId: '12a' }).success).toBe(false);
    expect(schema.safeParse({ furgonetkaCompanyId: '12' }).success).toBe(true);
  });

  it('should refuse a country code that is not two letters', () => {
    expect(schema.safeParse({ ...SENDER, furgonetkaSenderCountryCode: 'POL' }).success).toBe(false);
  });
});
