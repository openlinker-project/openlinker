import {
  resolveBaselinkerVariantAttributes,
  type BaselinkerNamedRow,
  type BaselinkerVariantNaming,
} from '../baselinker-variant-axes.policy';

const row = (name: string | null, features: Record<string, string> = {}): BaselinkerNamedRow => ({
  name,
  features: new Map(Object.entries(features)),
});

const COLOUR_AND_SIZE: BaselinkerVariantNaming = {
  separator: ',',
  axes: ['Colour', 'Size'],
  fallbackAxis: 'Variant',
};
const NO_AXES: BaselinkerVariantNaming = { ...COLOUR_AND_SIZE, axes: [] };

function resolve(
  parent: BaselinkerNamedRow,
  variants: BaselinkerNamedRow[],
  naming: BaselinkerVariantNaming = COLOUR_AND_SIZE,
): Array<Record<string, string> | null> {
  const byId = new Map(variants.map((variant, i) => [String(i + 1), variant]));
  return [...resolveBaselinkerVariantAttributes(parent, byId, naming).values()];
}

describe('resolveBaselinkerVariantAttributes', () => {
  const shirt = row('T-shirt Fjord', { Fabric: 'Cotton' });

  describe('parameters the variants state', () => {
    it('should win over the names', () => {
      expect(
        resolve(shirt, [
          row('T-shirt Fjord, black, M', { Kolor: 'Czarny', Rozmiar: 'M' }),
          row('T-shirt Fjord, black, L', { Kolor: 'Czarny', Rozmiar: 'L' }),
        ]),
      ).toEqual([
        { Kolor: 'Czarny', Rozmiar: 'M' },
        { Kolor: 'Czarny', Rozmiar: 'L' },
      ]);
    });

    it('should take the value of the main product for a variant that states none', () => {
      expect(
        resolve(row('Mug', { Colour: 'White' }), [
          row('Mug, S', { Size: 'S' }),
          row('Mug, S red', { Colour: 'Red', Size: 'S' }),
        ]),
      ).toEqual([
        { Colour: 'White', Size: 'S' },
        { Colour: 'Red', Size: 'S' },
      ]);
    });

    it('should leave out a parameter only some variants have', () => {
      expect(
        resolve(shirt, [
          row('T-shirt Fjord, M', { Size: 'M', Note: 'last ones' }),
          row('T-shirt Fjord, L', { Size: 'L' }),
        ]),
      ).toEqual([{ Size: 'M' }, { Size: 'L' }]);
    });

    it('should be completed from the names when two variants state the same', () => {
      expect(
        resolve(shirt, [
          row('T-shirt Fjord, black, M', { Season: 'Summer' }),
          row('T-shirt Fjord, black, L', { Season: 'Summer' }),
        ]),
      ).toEqual([
        { Season: 'Summer', Colour: 'black', Size: 'M' },
        { Season: 'Summer', Colour: 'black', Size: 'L' },
      ]);
    });
  });

  describe('axes from the names', () => {
    it('should give each part the axis at its position', () => {
      expect(
        resolve(shirt, [row('T-shirt Fjord, black, M'), row('T-shirt Fjord, white, M')]),
      ).toEqual([
        { Colour: 'black', Size: 'M' },
        { Colour: 'white', Size: 'M' },
      ]);
    });

    it('should split by the configured separator only', () => {
      expect(
        resolve(shirt, [row('T-shirt Fjord - blue-grey - M'), row('T-shirt Fjord - black - M')], {
          ...COLOUR_AND_SIZE,
          separator: ' - ',
        }),
      ).toEqual([
        { Colour: 'blue-grey', Size: 'M' },
        { Colour: 'black', Size: 'M' },
      ]);
    });

    it('should accept a name whose first part follows a space, and ignore case', () => {
      expect(resolve(shirt, [row('T-SHIRT FJORD black, M'), row('T-shirt Fjord black, L')])).toEqual([
        { Colour: 'black', Size: 'M' },
        { Colour: 'black', Size: 'L' },
      ]);
    });

    it('should read the name of a lone variant too', () => {
      expect(resolve(shirt, [row('T-shirt Fjord, black, M')])).toEqual([
        { Colour: 'black', Size: 'M' },
      ]);
    });
  });

  describe('one axis with the rest of the name', () => {
    it('should apply to every variant of the product when one name has another number of parts', () => {
      expect(resolve(shirt, [row('T-shirt Fjord, black, M'), row('T-shirt Fjord, XL')])).toEqual([
        { Variant: 'black, M' },
        { Variant: 'XL' },
      ]);
    });

    it('should keep the whole name of a variant not named after its product', () => {
      expect(resolve(shirt, [row('T-shirt Fjordowa, black, M'), row('Summer shirt, L')])).toEqual([
        { Variant: 'T-shirt Fjordowa, black, M' },
        { Variant: 'Summer shirt, L' },
      ]);
    });

    it('should apply when no axes are configured', () => {
      expect(
        resolve(shirt, [row('T-shirt Fjord, black, M'), row('T-shirt Fjord')], NO_AXES),
      ).toEqual([{ Variant: 'black, M' }, { Variant: 'T-shirt Fjord' }]);
    });

    it('should keep variants with the same name apart', () => {
      expect(
        resolve(shirt, [
          row('T-shirt Fjord, black, M'),
          row('T-shirt Fjord, Black, m'),
          row(null),
          row(null),
        ]),
      ).toEqual([
        { Variant: 'black, M (1)' },
        { Variant: 'Black, m (2)' },
        { Variant: '3' },
        { Variant: '4' },
      ]);
    });

    it('should not describe a lone variant named like its product', () => {
      expect(resolve(shirt, [row('T-shirt Fjord')])).toEqual([null]);
    });
  });
});
