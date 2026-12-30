import { describe, expect, it } from 'vitest';
import { currencyFractionDigits, currencySymbol } from './currency-parts';

describe('currency parts', () => {
  it('should give the symbol in the language of the app', () => {
    expect(currencySymbol('PLN', 'pl')).toBe('zł');
    expect(currencySymbol('PLN', 'en')).toBe('PLN');
    expect(currencySymbol('EUR', 'en')).toBe('€');
  });

  it('should give the decimal places the amount is shown with', () => {
    expect(currencyFractionDigits('PLN')).toBe(2);
    expect(currencyFractionDigits('JPY')).toBe(0);
    expect(currencyFractionDigits('KWD')).toBe(3);
  });
});
