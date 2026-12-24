/**
 * PrestaShop merchandise-return mapper (#4624).
 */
import { mapPrestashopReturn, prestashopReturnStatus } from '../prestashop-return.mapper';

describe('PrestaShop return mapper (#4624)', () => {
  const ret = {
    id: 12,
    idOrder: 7,
    state: 2,
    question: '  Za mały rozmiar ',
    dateAdd: '2026-12-21 10:00:00',
    dateUpd: '2026-12-21 10:05:00',
    lines: [
      {
        idOrderDetail: 31,
        productId: 5,
        productAttributeId: 9,
        reference: 'MYD-KLAS',
        name: 'Mydło naturalne, klasyczne',
        quantity: 2,
        unitPriceTaxIncl: 19.9,
      },
    ],
  };

  it('should map the return, its order line and the buyer question', () => {
    expect(mapPrestashopReturn(ret)).toMatchObject({
      externalReturnId: '12',
      externalOrderId: '7',
      rawStatus: 'WAITING_FOR_PACKAGE',
      isTerminalAtSource: false,
      lines: [
        {
          externalLineId: '31',
          sku: 'MYD-KLAS',
          name: 'Mydło naturalne, klasyczne',
          quantity: 2,
          unitPrice: 19.9,
          buyerComment: 'Za mały rozmiar',
        },
      ],
    });
  });

  it('should name states by id, never by the translated label, and mark the end states terminal', () => {
    expect(prestashopReturnStatus(4)).toBe('DENIED');
    expect(prestashopReturnStatus(9)).toBe('STATE_9');
    expect(mapPrestashopReturn({ ...ret, state: 5 }).isTerminalAtSource).toBe(true);
    expect(mapPrestashopReturn({ ...ret, question: '' }).lines[0]).not.toHaveProperty('buyerComment');
  });
});
