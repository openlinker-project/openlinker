/**
 * PrestaShop payment-method derivation (#3294)
 *
 * Only the two payment modules PrestaShop ships name a method. Everything else
 * - a cheque module, a third-party gateway, a missing or non-string column - is
 * `unknown`, however obvious the module name looks.
 *
 * @module libs/integrations/prestashop/src/infrastructure/mappers/__tests__
 */
import {
  classifyPrestashopPaymentModule,
  readPrestashopPaymentModule,
  withCashOnDeliveryPaymentStatus,
} from '../prestashop-payment-method';

describe('withCashOnDeliveryPaymentStatus', () => {
  it.each(['pending', 'processing', 'shipped', 'delivered'] as const)(
    'should fill the state\'s silence with cod for a core COD order in status %s',
    (orderStatus) => {
      expect(withCashOnDeliveryPaymentStatus(undefined, 'cash_on_delivery', orderStatus)).toBe(
        'cod',
      );
    },
  );

  it.each(['cancelled', 'refunded'] as const)(
    'should make no payment claim for a dead COD order in status %s',
    (orderStatus) => {
      expect(
        withCashOnDeliveryPaymentStatus(undefined, 'cash_on_delivery', orderStatus),
      ).toBeUndefined();
    },
  );

  it('should never override what the state already says', () => {
    expect(withCashOnDeliveryPaymentStatus('paid', 'cash_on_delivery', 'processing')).toBe('paid');
  });

  it.each(['bank_transfer', 'online', 'unknown'] as const)(
    'should keep reporting nothing for the non-COD method %s',
    (method) => {
      expect(withCashOnDeliveryPaymentStatus(undefined, method, 'processing')).toBeUndefined();
    },
  );
});

describe('classifyPrestashopPaymentModule (#3774)', () => {
  it.each([
    ['ps_cashondelivery', 'cash_on_delivery'],
    ['ps_wirepayment', 'bank_transfer'],
    ['PS_CashOnDelivery', 'cash_on_delivery'],
    ['  PS_WirePayment ', 'bank_transfer'],
    ['ps_checkpayment', 'unknown'],
    ['paypal', 'unknown'],
    ['payu', 'unknown'],
    ['przelewy24', 'unknown'],
    ['ps_cashondelivery_plus', 'unknown'],
    ['', 'unknown'],
  ])('should classify module %j as %s', (moduleName, expected) => {
    expect(classifyPrestashopPaymentModule(moduleName)).toBe(expected);
  });
});

describe('readPrestashopPaymentModule (#3774)', () => {
  it('should return the module trimmed but with its case left alone', () => {
    expect(readPrestashopPaymentModule({ module: '  PayU ' })).toBe('PayU');
  });

  it.each([[{}], [{ module: '' }], [{ module: '   ' }], [{ module: 42 }], [{ module: null }]])(
    'should report nothing for %j',
    (order) => {
      expect(readPrestashopPaymentModule(order)).toBeUndefined();
    }
  );

  it('should not read the human-readable payment label', () => {
    expect(readPrestashopPaymentModule({ module: 'payu', payment: 'Cash on delivery' })).toBe(
      'payu'
    );
  });
});
