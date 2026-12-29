import { collapseRepeats } from '../dhl-soap-fault.exception';

describe('collapseRepeats', () => {
  it('should say once what DHL repeated once per shipment', () => {
    const sentence = 'Zamawianie kuriera możliwe jest tylko wtedy, gdy miejsce nadania jest to samo. Spróbuj ponownie';
    expect(collapseRepeats(`Błędy walidacji zamówienia: ${[sentence, sentence, sentence].join(',')}`)).toBe(
      `Błędy walidacji zamówienia: ${sentence}`,
    );
  });

  it('should leave a message with commas of its own as it is', () => {
    const text = 'Błędy walidacji zamówienia: Nie możesz zamówić kuriera, bo X, Y i Z';
    expect(collapseRepeats(text)).toBe(text);
  });
});
