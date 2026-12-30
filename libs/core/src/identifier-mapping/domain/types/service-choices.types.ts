/**
 * Service Choices (ADR-093)
 *
 * Who serves an account: who carries its parcels and who issues its documents.
 * They are the account's DEFAULTS: a shipping rule for the exact delivery method
 * and a sales-document rule always win. The shop is chosen by
 * `masterCatalogConnectionId`, which existed before.
 *
 * All of them live on the account, so one save changes them together.
 *
 * Pure helpers (no I/O), the `stock-safety-buffer.types.ts` precedent.
 *
 * @module libs/core/src/identifier-mapping/domain/types
 */
import type { ConnectionConfig } from './connection.types';

export const SERVICE_CHOICES_CONFIG_KEY = 'serviceChoices';

/** Decided: nobody. Not the same as an absent choice, which nobody made yet. */
export const NO_SERVICE = 'none';
/** The account's own platform sells the label ("Wysyłam z Allegro"). Carriers only. */
export const OWN_SERVICE = 'self';

export const ServiceChoiceValues = ['locker', 'courier', 'invoice', 'receipt'] as const;
export type ServiceChoice = (typeof ServiceChoiceValues)[number];

/** A connection id, {@link NO_SERVICE} or {@link OWN_SERVICE}. */
export type ServiceChoices = Readonly<Partial<Record<ServiceChoice, string>>>;

/**
 * An account that brings orders, or a marketplace whose offers need a shop even
 * while its orders are switched off (Amazon). It is the kind of connection the
 * choices are made for.
 */
export function isSalesAccount(enabledCapabilities: readonly string[]): boolean {
  return (
    enabledCapabilities.includes('OrderSource') ||
    (enabledCapabilities.includes('OfferManager') && !enabledCapabilities.includes('ProductMaster'))
  );
}

export function readServiceChoices(config: ConnectionConfig | null | undefined): ServiceChoices {
  const raw: unknown = config?.[SERVICE_CHOICES_CONFIG_KEY];
  if (typeof raw !== 'object' || raw === null) return {};
  return Object.fromEntries(
    ServiceChoiceValues.flatMap((key) => {
      const value = (raw as Record<string, unknown>)[key];
      return typeof value === 'string' && value !== '' ? [[key, value]] : [];
    })
  );
}
