import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseSubdomain } from './fakturownia-config';
import { fakturowniaConnectionConfig } from './fakturownia-connection-config';

const { applyToConfig, readConfigToForm, schemaShape, superRefine } = fakturowniaConnectionConfig;
const schema = z.object(schemaShape).superRefine((values, ctx) => superRefine?.(values, ctx));

const CONFIG = {
  subdomain: 'acme',
  defaultPaymentMethod: 'cash',
  bankAccount: { id: '1', accountNumber: 'PL61', bankName: 'Santander' },
  annotationsDefault: { exemptionBasis: { kind: 'statute', text: 'art. 43' } },
  npTaxKind: 'export_service',
};

describe('fakturowniaConnectionConfig', () => {
  it('should bring a full config back unchanged', () => {
    expect(applyToConfig({}, readConfigToForm(CONFIG) as Record<string, unknown>)).toEqual(CONFIG);
  });

  it('should save a cleared field as null and leave the other keys alone', () => {
    const cleared = applyToConfig(
      { ...CONFIG, custom: 1 },
      { fakturowniaBankAccount: '', fakturowniaNpTaxKind: '', fakturowniaPaymentMethod: '' },
    );
    expect(cleared).toEqual({
      ...CONFIG,
      custom: 1,
      bankAccount: null,
      npTaxKind: null,
      defaultPaymentMethod: null,
    });
  });

  it('should clear the legal basis only when both halves are empty', () => {
    const half = applyToConfig(CONFIG, { fakturowniaExemptionText: '' });
    expect(half.annotationsDefault).toEqual({ exemptionBasis: { kind: 'statute', text: '' } });
    expect(applyToConfig(half, { fakturowniaExemptionKind: '' }).annotationsDefault).toEqual({
      exemptionBasis: null,
    });
  });

  it.each([
    [{ fakturowniaExemptionKind: 'statute', fakturowniaExemptionText: '' }, 'fakturowniaExemptionText'],
    [{ fakturowniaExemptionKind: '', fakturowniaExemptionText: 'art. 43' }, 'fakturowniaExemptionKind'],
    [{ fakturowniaSubdomain: 'https://evil.com' }, 'fakturowniaSubdomain'],
  ])('should refuse %o', (values, field) => {
    expect(schema.safeParse(values).error?.issues[0]?.path).toEqual([field]);
  });

  it('should reduce a pasted address to the account name, and refuse other hosts', () => {
    expect(parseSubdomain('https://Acme.fakturownia.pl/invoices')).toBe('acme');
    expect(parseSubdomain('acme.fakturownia.pl.evil.com')).toBeNull();
    expect(
      applyToConfig({}, { fakturowniaSubdomain: 'https://acme.fakturownia.pl/' }).subdomain,
    ).toBe('acme');
  });
});
