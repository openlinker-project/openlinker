/**
 * Sales spaces API types
 *
 * `GET /sales-spaces/overview` and the writes behind the connections page (#4667).
 *
 * @module features/sales-spaces/api
 */
import type { PlatformPlace } from '../../../shared/plugins';

/** The setup steps are the places on the way of an order. */
export type SetupStep = PlatformPlace;

/** One connection to make. Never holds login data: the server refuses unknown fields. */
export interface SetupPlanItem {
  id: string;
  platformType: string;
  roles: SetupStep[];
  connectionId?: string;
}

export interface SetupPlan {
  /** The guide of a sales space made on this page has not been finished yet. */
  guide: boolean;
  /** The open step of the guide. */
  step?: SetupStep;
  items: SetupPlanItem[];
  /** Labels come from the marketplace's own service. */
  marketplaceLabels: boolean;
}

export interface SalesSpace {
  id: string;
  /** `null`: the sales space that got the connections made before sales spaces existed. */
  name: string | null;
  /** `#rrggbb`. */
  color: string;
  isDefault: boolean;
  skippedSteps: SetupStep[];
  setupPlan: SetupPlan | null;
}

export type ServedBy =
  | 'choice'
  | 'only-option'
  | 'rules'
  | 'shop'
  | 'marketplace'
  | 'nobody'
  | 'not-chosen'
  | 'unknown';

export interface Serving {
  connectionId: string | null;
  by: ServedBy;
}

export type ServiceChoice = 'shop' | 'locker' | 'courier' | 'invoice' | 'receipt';

export type AccountWay = Record<ServiceChoice, Serving> & {
  rules: { shipping: boolean; documents: boolean };
  /** `otherShopIds` get the orders as well, unless they go only to the shop of the account. */
  orders: { onlyToShop: boolean; otherShopIds: string[] };
};

export type TroubleKind = 'login' | 'key' | 'no-sales-space';
export type TroubleEffect =
  | 'orders-not-fetched'
  | 'offers-not-updated'
  | 'labels-not-printed'
  | 'documents-not-issued';

export interface OverviewConnection {
  id: string;
  name: string;
  platformType: string;
  status: string;
  statusChangedAt: string | null;
  enabledCapabilities: string[];
  salesSpaceId: string | null;
  sharedWithSalesSpaceIds: string[];
  /** `null`: could not be read. */
  ordersToday: number | null;
  lastOrderAt: string | null;
  issues: 'manual' | 'auto-on-paid' | 'auto-on-shipped' | 'batched' | null;
  /** `null`: not a sales account. */
  way: AccountWay | null;
  trouble: { kind: TroubleKind; effects: TroubleEffect[]; salesSpaceIds: string[] } | null;
}

export interface SalesSpacesOverview {
  salesSpaces: SalesSpace[];
  connections: OverviewConnection[];
  /** OpenLinker's own order handling. It belongs to no sales space. */
  oms: { id: string; name: string } | null;
}

export interface SalesSpacePatch {
  color?: string;
  name?: string;
  skippedSteps?: SetupStep[];
  setupPlan?: SetupPlan | null;
}

/** A connection id, `none`, or `self` for the labels of the account's own platform. */
export type ServiceChoices = Partial<Record<ServiceChoice, string>> & { onlyToShop?: boolean };
