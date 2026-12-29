/**
 * Connection payment-methods view types (#3774)
 *
 * @module apps/api/src/orders/application/types
 */
import type { PaymentMethod, PaymentMethodResolution } from '@openlinker/core/orders';

/**
 * Whether the connection's integration honours the operator's map.
 * `unknown` means the connection could not be asked (disabled, credentials,
 * adapter failure) - never read as `unsupported`.
 */
export const PaymentMethodMapSupportValues = ['supported', 'unsupported', 'unknown'] as const;
export type PaymentMethodMapSupport = (typeof PaymentMethodMapSupportValues)[number];

export interface ObservedPaymentMethodItem {
  readonly sourcePaymentMethod: string;
  readonly orderCount: number;
  readonly lastSeenAt: Date;
  /**
   * The name the source shows for it (#3775): from the orders themselves, else
   * from the connection's own payment list. Null when neither has one, and
   * then the identifier is the only name there is.
   */
  readonly label: string | null;
  /** Orders still `unknown` that mapping it would fill now (#3775). */
  readonly waitingCount: number;
  /** What the platform itself says; null unless `mapSupport` is `supported`. */
  readonly platformMethod: PaymentMethod | null;
  /** What the operator's map says; null unless supported and mapped. */
  readonly operatorMethod: PaymentMethod | null;
  readonly resolvedMethod: PaymentMethod | null;
  readonly resolvedBy: PaymentMethodResolution | null;
}

export interface ConnectionPaymentMethodsView {
  readonly mapSupport: PaymentMethodMapSupport;
  readonly windowDays: number;
  readonly items: readonly ObservedPaymentMethodItem[];
}

/** One connection's block of the all-connections read (#3775). */
export interface ConnectionPaymentMethodsGroup extends ConnectionPaymentMethodsView {
  readonly connectionId: string;
  readonly connectionName: string;
  readonly platformType: string;
}

export interface AllPaymentMethodsView {
  readonly windowDays: number;
  readonly connections: readonly ConnectionPaymentMethodsGroup[];
}

/** What one map-entry write did (#3775). */
export interface PaymentMethodMapEntryResult {
  /** Normalised identifier the entry is stored under. */
  readonly sourcePaymentMethod: string;
  readonly method: PaymentMethod | null;
  /** Waiting orders the new entry filled; 0 when the entry was removed. */
  readonly filledOrders: number;
}
