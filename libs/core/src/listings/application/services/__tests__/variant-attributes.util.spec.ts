import { mergeSourceAttributes } from '../variant-attributes.util';

describe('mergeSourceAttributes', () => {
  it('should let the variant win for the same name and keep its spelling', () => {
    expect(
      mergeSourceAttributes(
        [
          { name: 'colour', value: 'White' },
          { name: 'Material', value: 'Cotton' },
        ],
        { Colour: 'Red', Size: 'M' }
      )
    ).toEqual({ Colour: 'Red', Material: 'Cotton', Size: 'M' });
  });

  it('should not let a blank attribute of the variant hide a feature', () => {
    expect(mergeSourceAttributes([{ name: 'Colour', value: 'White' }], { Colour: ' ' })).toEqual({
      Colour: 'White',
    });
  });

  it('should keep every value of a repeated feature once', () => {
    expect(
      mergeSourceAttributes(
        [
          { name: 'Material', value: 'Cotton' },
          { name: 'Material', value: 'Wool' },
          { name: 'material', value: 'Cotton' },
          { name: ' ', value: 'x' },
          { name: 'Note', value: '' },
        ],
        null
      )
    ).toEqual({ Material: 'Cotton, Wool' });
  });

  it('should return nothing when neither side states anything', () => {
    expect(mergeSourceAttributes(undefined, null)).toEqual({});
  });
});
