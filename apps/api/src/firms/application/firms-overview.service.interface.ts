/**
 * Firms Overview Service Interface
 *
 * @module apps/api/src/firms/application
 */
import type { Firm } from '@openlinker/core/firms';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { InvoiceTriggerModel } from '@openlinker/core/invoicing';

export const FIRMS_OVERVIEW_SERVICE_TOKEN = Symbol('IFirmsOverviewService');

export const ServedByValues = [
  /** Chosen for this account. */
  'choice',
  /** Nobody chose, and there is only one. */
  'only-option',
  /** Detailed rules decide. `connectionId` is set when they all name one connection. */
  'rules',
  /** The shop it was bought in does it. */
  'shop',
  /** The marketplace does it, in its own panel or with its own labels. */
  'marketplace',
  /** Chosen: nobody. */
  'nobody',
  'not-chosen',
  /** This part could not be read. */
  'unknown',
] as const;
export type ServedBy = (typeof ServedByValues)[number];

export interface Serving {
  readonly connectionId: string | null;
  readonly by: ServedBy;
}

/** Which way the orders of one account go. */
export interface AccountWay {
  readonly shop: Serving;
  readonly locker: Serving;
  readonly courier: Serving;
  readonly invoice: Serving;
  readonly receipt: Serving;
  /** Detailed rules that win over the choices above. */
  readonly rules: { readonly shipping: boolean; readonly documents: boolean };
  /** Whether orders go to `shop` alone, and which other shops of the firm could get them too. */
  readonly orders: { readonly onlyToShop: boolean; readonly otherShopIds: readonly string[] };
}

export const TroubleKindValues = ['login', 'key', 'no-firm'] as const;
export const TroubleEffectValues = [
  'orders-not-fetched',
  'offers-not-updated',
  'labels-not-printed',
  'documents-not-issued',
] as const;

export interface ConnectionTrouble {
  /** `login`: sign in on the platform again. `key`: its login data is refused. */
  readonly kind: (typeof TroubleKindValues)[number];
  readonly effects: ReadonlyArray<(typeof TroubleEffectValues)[number]>;
  readonly firmIds: readonly string[];
}

export interface OverviewConnection {
  readonly connection: Connection;
  /** The only firm also for a connection nobody gave to it: the engine treats it so. */
  readonly firmId: string | null;
  readonly sharedWithFirmIds: readonly string[];
  /** `null`: could not be read. */
  readonly ordersToday: number | null;
  readonly lastOrderAt: Date | null;
  /** When a program issues its documents. `null` for a connection that issues none. */
  readonly issues: InvoiceTriggerModel | null;
  /** `null` for a connection that is not a sales account. */
  readonly way: AccountWay | null;
  readonly trouble: ConnectionTrouble | null;
}

export interface FirmsOverview {
  readonly firms: readonly Firm[];
  readonly connections: readonly OverviewConnection[];
  /** OpenLinker's own order handling. It belongs to no firm and to no account. */
  readonly oms: Pick<Connection, 'id' | 'name'> | null;
}

export interface IFirmsOverviewService {
  /**
   * Every firm and connection of the page, and the way each account's orders go.
   * Asks no shop, and the number of reads does not grow with the connections.
   */
  read(): Promise<FirmsOverview>;
}
