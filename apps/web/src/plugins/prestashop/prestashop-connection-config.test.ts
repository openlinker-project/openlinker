/**
 * PrestaShop connection-config contribution tests (ADR-063)
 *
 * `defaultTaxRulesGroupId` is the one field the contribution owns: a whole
 * number (0 included) or absent. Clearing it writes `null` rather than
 * deleting the key - the host submit merges `{ ...fresh.config, ...patch }`
 * shallowly, so a deleted top-level key would come back on the next refetch.
 *
 * @module plugins/prestashop
 */
import { describe, expect, it } from 'vitest';
import { prestashopConnectionConfig } from './prestashop-connection-config';

const { readConfigToForm, applyToConfig, schemaShape } = prestashopConnectionConfig;

describe('prestashopConnectionConfig', () => {
  describe('readConfigToForm', () => {
    it('should read a stored number back as a string', () => {
      expect(readConfigToForm({ defaultTaxRulesGroupId: 7 })).toEqual({
        prestashopDefaultTaxRulesGroupId: '7',
      });
    });

    it('should read a stored 0 back as "0" - zero is a valid tax-rules group id', () => {
      expect(readConfigToForm({ defaultTaxRulesGroupId: 0 })).toEqual({
        prestashopDefaultTaxRulesGroupId: '0',
      });
    });

    it('should read a stored whole-number string back trimmed', () => {
      expect(readConfigToForm({ defaultTaxRulesGroupId: ' 12 ' })).toEqual({
        prestashopDefaultTaxRulesGroupId: '12',
      });
    });

    it('should read as empty when the key is absent, null, or unparseable', () => {
      const empty = { prestashopDefaultTaxRulesGroupId: '' };
      expect(readConfigToForm({})).toEqual(empty);
      expect(readConfigToForm({ defaultTaxRulesGroupId: null })).toEqual(empty);
      expect(readConfigToForm({ defaultTaxRulesGroupId: '12abc' })).toEqual(empty);
      expect(readConfigToForm({ defaultTaxRulesGroupId: -1 })).toEqual(empty);
      expect(readConfigToForm({ defaultTaxRulesGroupId: 1.5 })).toEqual(empty);
    });
  });

  describe('applyToConfig', () => {
    it('should write a whole-number value as a number and keep sibling keys', () => {
      expect(
        applyToConfig(
          { baseUrl: 'https://shop.example.com' },
          { prestashopDefaultTaxRulesGroupId: '3' }
        )
      ).toEqual({ baseUrl: 'https://shop.example.com', defaultTaxRulesGroupId: 3 });
    });

    it('should accept 0 as a valid tax-rules group id', () => {
      expect(applyToConfig({}, { prestashopDefaultTaxRulesGroupId: '0' })).toEqual({
        defaultTaxRulesGroupId: 0,
      });
    });

    it('should trim the value before writing it', () => {
      expect(applyToConfig({}, { prestashopDefaultTaxRulesGroupId: ' 9 ' })).toEqual({
        defaultTaxRulesGroupId: 9,
      });
    });

    it('should clear to null rather than deleting the key once the field is emptied', () => {
      expect(applyToConfig({ defaultTaxRulesGroupId: 3 }, { prestashopDefaultTaxRulesGroupId: '' })).toEqual(
        { defaultTaxRulesGroupId: null }
      );
    });

    it('should write null for an unparseable value too - clearing is not only about ""', () => {
      expect(
        applyToConfig({ defaultTaxRulesGroupId: 3 }, { prestashopDefaultTaxRulesGroupId: '12abc' })
      ).toEqual({ defaultTaxRulesGroupId: null });
    });

    it('should leave the stored value untouched when the patch carries no PrestaShop field', () => {
      const config = { baseUrl: 'a', defaultTaxRulesGroupId: 3 };
      expect(applyToConfig(config, { somethingElse: 'x' })).toEqual(config);
      expect(applyToConfig(config, {})).toEqual(config);
    });

    it('should preserve sibling keys when clearing to null', () => {
      expect(
        applyToConfig(
          { baseUrl: 'https://shop.example.com', defaultTaxRulesGroupId: 3 },
          { prestashopDefaultTaxRulesGroupId: '' }
        )
      ).toEqual({ baseUrl: 'https://shop.example.com', defaultTaxRulesGroupId: null });
    });
  });

  describe('schemaShape', () => {
    const schema = schemaShape.prestashopDefaultTaxRulesGroupId!;

    it('should accept empty, undefined, and a whole number including 0', () => {
      expect(schema.safeParse('').success).toBe(true);
      expect(schema.safeParse(undefined).success).toBe(true);
      expect(schema.safeParse('0').success).toBe(true);
      expect(schema.safeParse('12').success).toBe(true);
    });

    it('should accept a value with surrounding whitespace', () => {
      expect(schema.safeParse(' 7 ').success).toBe(true);
    });

    it('should refuse a negative, non-integer, or non-numeric value', () => {
      expect(schema.safeParse('-3').success).toBe(false);
      expect(schema.safeParse('1.5').success).toBe(false);
      expect(schema.safeParse('abc').success).toBe(false);
      expect(schema.safeParse('12abc').success).toBe(false);
    });
  });
});
