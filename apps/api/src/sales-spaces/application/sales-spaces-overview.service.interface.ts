/**
 * Sales spaces Overview Service Interface
 *
 * @module apps/api/src/sales-spaces/application
 */
import type { SalesSpace } from '@openlinker/core/sales-spaces';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { InvoiceTriggerModel } from '@openlinker/core/invoicing';

export const SALES_SPACES_OVERVIEW_SERVICE_TOKEN = Symbol('ISalesSpacesOverviewService');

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
  /** Whether orders go to `shop` alone, and which other shops of the sales space could get them too. */
  readonly orders: { readonly onlyToShop: boolean; readonly otherShopIds: readonly string[] };
}

export const TroubleKindValues = ['login', 'key', 'no-sales-space'] as const;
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
  readonly salesSpaceIds: readonly string[];
}

export interface OverviewConnection {
  readonly connection: Connection;
  /** The only sales space also for a connection nobody gave to it: the engine treats it so. */
  readonly salesSpaceId: string | null;
  readonly sharedWithSalesSpaceIds: readonly string[];
  /** `null`: could not be read. */
  readonly ordersToday: number | null;
  readonly lastOrderAt: Date | null;
  /** When a program issues its documents. `null` for a connection that issues none. */
  readonly issues: InvoiceTriggerModel | null;
  /** `null` for a connection that is not a sales account. */
  readonly way: AccountWay | null;
  readonly trouble: ConnectionTrouble | null;
}

export interface SalesSpacesOverview {
  readonly salesSpaces: readonly SalesSpace[];
  readonly connections: readonly OverviewConnection[];
  /** OpenLinker's own order handling. It belongs to no sales space and to no account. */
  readonly oms: Pick<Connection, 'id' | 'name'> | null;
}

export interface ISalesSpacesOverviewService {
  /**
   * Every sales space and connection of the page, and the way each account's orders go.
   * Asks no shop, and the number of reads does not grow with the connections.
   */
  read(): Promise<SalesSpacesOverview>;
}
