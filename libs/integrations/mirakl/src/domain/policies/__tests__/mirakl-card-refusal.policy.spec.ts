import { describeMiraklCardRefusal } from '../mirakl-card-refusal.policy';

describe('describeMiraklCardRefusal', () => {
  it('should name each attribute the operator required, one error per attribute', () => {
    // Empik staging, import 30730 (2026-12-21).
    const errors = describeMiraklCardRefusal(
      'MCM-04000|422:["Optyka: Podanie wartości jest wymagane" "Złącza połączeniowe: Podanie wartości jest wymagane"]',
      'Empik'
    );

    expect(errors).toEqual([
      {
        code: 'MIRAKL_CARD_ATTRIBUTE_REQUIRED',
        message: 'Empik needs "Optyka" to create the product card.',
      },
      {
        code: 'MIRAKL_CARD_ATTRIBUTE_REQUIRED',
        message: 'Empik needs "Złącza połączeniowe" to create the product card.',
      },
    ]);
  });

  it('should name a required attribute the report gives by its code', () => {
    // Empik staging, import 30735 (2026-12-21).
    const errors = describeMiraklCardRefusal(
      "MCM-05000|The 'ZDJECIE_OKLADKI_PRZOD_DUZY' attribute is required.",
      'Empik'
    );

    expect(errors).toEqual([
      {
        code: 'MIRAKL_CARD_ATTRIBUTE_REQUIRED',
        message: 'Empik needs "ZDJECIE_OKLADKI_PRZOD_DUZY" to create the product card.',
      },
    ]);
  });

  it('should keep any other message of the list, without the error code', () => {
    const errors = describeMiraklCardRefusal(
      'MCM-04000|422:["Pamięć RAM: Podanie wartości jest wymagane" "Tytuł: Za długi tekst"]',
      'Empik'
    );

    expect(errors).toEqual([
      {
        code: 'MIRAKL_CARD_ATTRIBUTE_REQUIRED',
        message: 'Empik needs "Pamięć RAM" to create the product card.',
      },
      { code: 'MIRAKL_CARD_REFUSED', message: 'Tytuł: Za długi tekst' },
    ]);
  });

  it('should return a reason it cannot read as it is', () => {
    expect(describeMiraklCardRefusal('Mirakl reported failed lines without naming them', 'Empik')).toEqual([
      { code: 'MIRAKL_CARD_REFUSED', message: 'Mirakl reported failed lines without naming them' },
    ]);
  });
});
