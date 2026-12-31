/**
 * Label card state, input and output types
 *
 * One neutral shape in, one neutral shape out. The bench and the order detail
 * each map their own data into `LabelCardInput`, so the two surfaces cannot name
 * the same label in different states. The output carries copy KEYS only: the
 * resolver never calls i18n.
 *
 * @module apps/web/src/features/shipments/lib
 */
import type { CardRole } from '../../../shared/types/card-role.types';

/** The mockup's `LStage`, plus the bench's `pending` and the fail-closed `unknown`. */
export const LabelCardStageValues = [
  'none',
  'pending',
  'buying',
  'generated',
  'dispatched',
  'inTransit',
  'delivered',
  'failed',
  'cancelled',
  'doubt',
  'shop',
  'outside',
  'off',
  'unmapped',
  'unknown',
] as const;
export type LabelCardStage = (typeof LabelCardStageValues)[number];

/**
 * What the adapter could read about the shipment itself. `absent` is "no
 * shipment exists"; `unrecognised` is "one exists and this build does not know
 * its status", which must never read as `absent`.
 */
export const LabelCardStatusValues = [
  'absent',
  'pending',
  'draft',
  'generated',
  'dispatched',
  'in-transit',
  'delivered',
  'failed',
  'cancelled',
  'void-in-doubt',
  'unrecognised',
] as const;
export type LabelCardStatus = (typeof LabelCardStatusValues)[number];

export const LabelCardRouteCaseValues = [
  'buys-label',
  'carrier-off',
  'shop-ships',
  'no-carrier',
  'unknown',
] as const;
export type LabelCardRouteCase = (typeof LabelCardRouteCaseValues)[number];

/** `confirmed`: the carrier voided it. `in-doubt`: it did not confirm. */
export type LabelCardVoidOutcome = 'none' | 'confirmed' | 'in-doubt';

export interface LabelCardParcel {
  readonly template: string | null;
  readonly lengthMm: number | null;
  readonly widthMm: number | null;
  readonly heightMm: number | null;
  readonly weightGrams: number | null;
}

export interface LabelCardInput {
  readonly surface: 'bench' | 'order';
  readonly status: LabelCardStatus;
  readonly trackingNumber: string | null;
  readonly carrierName: string | null;
  readonly methodLabel: string | null;
  /** The locker or pickup point the buyer chose, when the method has one. */
  readonly pickupPoint: string | null;
  readonly routeCase: LabelCardRouteCase;
  /** An operator saved a rule for the delivery method, versus the default route. */
  readonly fromRule: boolean;
  /** The order left without an OpenLinker shipment, e.g. a marketplace-fulfilled one. */
  readonly dispatchedOutsideOl: boolean;
  /** Bench: the box is closed. Order detail: always `true`. */
  readonly closed: boolean;
  readonly parcel: LabelCardParcel | null;
  readonly voidOutcome: LabelCardVoidOutcome;
  /** Bench only: how far a pending label is. Decides the wording, never the stage. */
  readonly pendingPhase?: 'awaiting-purchase' | 'purchasing' | null;
  readonly role: CardRole;
}

export type CardTone = 'ok' | 'wait' | 'warn' | 'err' | 'off';

export const LabelRailStepValues = [
  'created',
  'labelled',
  'handedOver',
  'inTransit',
  'delivered',
] as const;
export type LabelRailStep = (typeof LabelRailStepValues)[number];

export interface LabelCardRail {
  readonly steps: readonly LabelRailStep[];
  /** Index of the current step; `-1` is before the first. */
  readonly at: number;
  readonly stop: { readonly tone: 'err' | 'off'; readonly key: 'failed' | 'cancelled' | 'doubt' } | null;
}

export type LabelCardTrackingFact = 'shop-provides' | 'value' | 'after-label' | 'none';

export interface LabelCardFacts {
  readonly carrier: 'connection' | 'shop' | 'unassigned';
  readonly destination: 'pickup' | 'address';
  readonly parcel: boolean;
  readonly tracking: LabelCardTrackingFact;
  readonly handedOver: 'handed' | 'delivered' | null;
  readonly chosenBy: 'rule' | 'default' | null;
}

export interface LabelCardCallout {
  readonly tone: CardTone;
  readonly key: LabelCardStage;
  readonly spinner: boolean;
  /** Failed only: whether the carrier's own words may be shown to this role. */
  readonly detailVisible: boolean;
}

export const LabelCardActionIdValues = [
  'print',
  'changeSize',
  'generate',
  'markHandedOver',
  'download',
  'void',
  'voidSent',
  'regenerate',
  'changePickup',
  'generateNew',
  'switchOn',
  'assignCarrier',
] as const;
export type LabelCardActionId = (typeof LabelCardActionIdValues)[number];

export interface LabelCardAction {
  readonly id: LabelCardActionId;
  readonly emphasis: 'primary' | 'default';
  /** Goes in the overflow menu rather than the button row. */
  readonly overflow: boolean;
}

export interface LabelCardState {
  readonly stage: LabelCardStage;
  /** The badge of a route stage; `null` when the card shows the parcel's status instead. */
  readonly badgeTone: CardTone | null;
  /** `null` when the stage has no shipment lifecycle to draw. */
  readonly rail: LabelCardRail | null;
  readonly facts: LabelCardFacts;
  readonly callout: LabelCardCallout | null;
  readonly actions: readonly LabelCardAction[];
  /** A label exists that can be printed or downloaded. */
  readonly hasLabel: boolean;
  /** Bench only: a failed label on a box that is still open reads neutrally (G03-6). */
  readonly failedWhileOpen: boolean;
}
