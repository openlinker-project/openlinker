/**
 * Payment-method map, browser side (#3775)
 *
 * The choices an operator may give a payment identifier: every neutral method
 * except `unknown` (mapping to it decides nothing, and the API refuses it).
 * The map itself is written one entry at a time through
 * `PUT /connections/:id/payment-methods/map`, never as form state.
 *
 * @module features/connections/lib
 */
import {
  PaymentMethodValues,
  type PaymentMethod,
} from '../../../shared/types/payment-method.types';

export type MappablePaymentMethod = Exclude<PaymentMethod, 'unknown'>;

export const MAPPABLE_PAYMENT_METHODS = PaymentMethodValues.filter(
  (value): value is MappablePaymentMethod => value !== 'unknown',
);
