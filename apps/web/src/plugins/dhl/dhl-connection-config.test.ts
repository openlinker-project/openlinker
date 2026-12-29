/**
 * dhlConnectionConfig tests
 *
 * The edit page reads the stored config into the form and writes each
 * keystroke back. Pins that an environment switch lands on `config.environment`
 * and reads back, and that a sender edit keeps its siblings and unknown keys.
 *
 * @module plugins/dhl
 */
import { describe, expect, it } from 'vitest';

import { mergeStructuredIntoConfig } from '../../features/connections';
import { dhlConnectionConfig } from './dhl-connection-config';

const STORED = {
  environment: 'sandbox',
  accountNumber: '1234567',
  senderAddress: {
    street: 'Magazynowa',
    houseNumber: '1',
    city: 'Warszawa',
    postalCode: '00-001',
    phone: '+48111222333',
    company: 'ACME',
  },
  custom: 'kept',
};

describe('dhlConnectionConfig', () => {
  it('should write an environment switch to config.environment and read it back', () => {
    const next = mergeStructuredIntoConfig(STORED, { dhlEnvironment: 'production' }, dhlConnectionConfig);

    expect(next.environment).toBe('production');
    expect(dhlConnectionConfig.readConfigToForm(next).dhlEnvironment).toBe('production');
  });

  it('should hydrate every field and default the label format to BLP when absent', () => {
    const form = dhlConnectionConfig.readConfigToForm(STORED);

    expect(form).toMatchObject({
      dhlEnvironment: 'sandbox',
      dhlAccountNumber: '1234567',
      dhlLabelType: 'BLP',
      dhlSenderStreet: 'Magazynowa',
      dhlSenderCompany: 'ACME',
      dhlSenderApartmentNumber: '',
    });
  });

  it('should change one sender leaf and keep the rest of the config', () => {
    const next = dhlConnectionConfig.applyToConfig(STORED, { dhlSenderCity: 'Kraków' });

    expect(next.senderAddress).toEqual({ ...STORED.senderAddress, city: 'Kraków' });
    expect(next.custom).toBe('kept');
    expect(next.accountNumber).toBe('1234567');
  });

  it('should drop a cleared optional sender leaf from the object', () => {
    const next = dhlConnectionConfig.applyToConfig(STORED, { dhlSenderCompany: '' });

    expect(next.senderAddress).not.toHaveProperty('company');
  });

  it('should write the chosen label format', () => {
    expect(dhlConnectionConfig.applyToConfig(STORED, { dhlLabelType: 'ZBLP' }).labelType).toBe('ZBLP');
  });

  it('should refuse a customer number that is not 7 digits', () => {
    const rule = dhlConnectionConfig.schemaShape.dhlAccountNumber;

    expect(rule?.safeParse('12345').success).toBe(false);
    expect(rule?.safeParse('1234567').success).toBe(true);
  });
});
