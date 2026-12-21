/**
 * Mirakl Value Search Policy: unit tests (#4616)
 *
 * @module libs/integrations/mirakl/src/domain/policies
 */
import { foldMiraklLabel, searchMiraklValueList } from '../mirakl-value-search.policy';

const values = [
  { code: 'A', label: 'Sony Europe' },
  { code: 'B', label: 'Sony' },
  { code: 'C', label: 'Best Sony Store' },
  { code: 'D', label: 'Łucznik' },
  { code: '', label: 'No code' },
  { code: 'E' },
];

describe('searchMiraklValueList', () => {
  it('should put the exact match first, then prefixes, then other matches', () => {
    expect(searchMiraklValueList(values, 'sony', 10).map((entry) => entry.id)).toEqual([
      'B',
      'A',
      'C',
    ]);
  });

  it('should match regardless of case and diacritics', () => {
    expect(searchMiraklValueList(values, 'LUCZ', 10)).toEqual([{ id: 'D', value: 'Łucznik' }]);
  });

  it('should return at most the limit', () => {
    expect(searchMiraklValueList(values, 'sony', 2)).toHaveLength(2);
  });

  it('should return nothing for a blank query and skip entries without a code', () => {
    expect(searchMiraklValueList(values, '  ', 10)).toEqual([]);
    expect(searchMiraklValueList(values, 'no code', 10)).toEqual([]);
  });

  it('should use the code as the label when the entry has none', () => {
    expect(searchMiraklValueList(values, 'e', 10)).toContainEqual({ id: 'E', value: 'E' });
  });
});

describe('foldMiraklLabel', () => {
  it('should lowercase, drop diacritics and collapse spaces', () => {
    expect(foldMiraklLabel('  Łódź   Kaliska ')).toBe('lodz kaliska');
  });
});
