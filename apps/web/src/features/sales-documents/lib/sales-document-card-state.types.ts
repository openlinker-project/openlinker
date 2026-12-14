/**
 * Sales document card state, input and output types
 *
 * One neutral shape in, one out. The bench and the order detail each map their
 * own data into `SalesDocumentCardInput`, so both name the same document in the
 * same state. The output carries copy KEYS only: the resolver never calls i18n.
 *
 * @module apps/web/src/features/sales-documents/lib
 */
import type { CardRole } from '../../../shared/types/card-role.types';

export const SalesDocumentCardStageValues = [
  'issuing',
  'waiting',
  'issued',
  'link',
  'notPrintable',
  'ksefRejected',
  'rejected',
  'doubt',
  'blocked',
  'none',
  'batch',
  'request',
  'unknown',
  'unmatched',
  'checking',
] as const;
export type SalesDocumentCardStage = (typeof SalesDocumentCardStageValues)[number];

/** `none` is "no document of any kind"; `unknown` is a kind this build does not know. */
export type SalesDocumentCardKind = 'invoice' | 'fiscal-receipt' | 'none' | 'unknown';

/**
 * What the adapter could read about the document itself. `unrecognised` is "a
 * document exists and this build does not know its status", never `absent`.
 */
export type SalesDocumentCardStatus =
  | 'absent'
  | 'issuing'
  | 'issued'
  | 'rejected'
  | 'in-doubt'
  | 'unrecognised';

/** The authority's clearance status, as `RegulatoryStatus` spells it. */
export type SalesDocumentRegulatoryStatus =
  | 'not-applicable'
  | 'pending-submission'
  | 'submitted'
  | 'cleared'
  | 'accepted'
  | 'rejected';

export type ReceiptLinkReading = 'idle' | 'loading' | 'ready' | 'failed' | 'missing';

export type WarehouseReleaseReading = 'released' | 'not-released' | 'not-applicable';

export interface SalesDocumentCardInput {
  readonly surface: 'bench' | 'order';
  readonly kind: SalesDocumentCardKind;
  readonly status: SalesDocumentCardStatus;
  readonly documentNumber: string | null;
  readonly ksefNumber: string | null;
  /** `null` when the surface cannot read it (an API older than #4338). */
  readonly regulatoryStatus: SalesDocumentRegulatoryStatus | null;
  /** The document goes through KSeF, whichever provider sends it. */
  readonly ksefTracked: boolean;
  /** Invoices: issued AND a PDF can be fetched and printed. */
  readonly printable: boolean;
  /** Invoices: the authority's public page a person can print from. */
  readonly verificationUrl: string | null;
  /** Receipts: what the registration produced that can be handed over. */
  readonly receiptHandover: 'document' | 'link' | null;
  readonly receiptLink: ReceiptLinkReading;
  readonly blockReason: string | null;
  readonly unresolvedReason: string | null;
  readonly providerPlatformType: string | null;
  /** Whether the buyer was sent the document. `null` = not known. */
  readonly mailed: boolean | null;
  readonly warehouseRelease: WarehouseReleaseReading | null;
  /** A gift order: the invoice does not go in the box. Owned by the bench epic. */
  readonly gift: boolean;
  /**
   * #4461: `awaiting` - a line matches no catalogue product, so no document yet;
   * `checking` - the line was matched or accepted and the order is being read
   * again; `accepted` - an operator processed such a line without a product,
   * which can be undone until a document exists. Absent on surfaces that do not
   * read it.
   */
  readonly unmatched?: 'awaiting' | 'checking' | 'accepted' | null;
  readonly role: CardRole;
}

export type DocumentCardTone = 'ok' | 'wait' | 'warn' | 'err' | 'off';

export const KsefRailStepValues = ['issued', 'sentToKsef', 'accepted'] as const;
export type KsefRailStep = (typeof KsefRailStepValues)[number];

export interface SalesDocumentCardRail {
  readonly steps: readonly KsefRailStep[];
  readonly at: number;
  readonly stop: { readonly tone: 'err'; readonly key: 'rejected' } | null;
}

/** What the buyer-facing handover of a registered receipt looks like. */
export type ReceiptHandoverState = 'print' | 'link' | 'linkWait' | 'linkFail' | 'noLink';

export interface SalesDocumentCardFacts {
  readonly issuedBy: boolean;
  readonly why: 'rule' | 'no-rule' | 'unmatched';
  readonly number: 'value' | 'none' | null;
  readonly ksefNumber: 'value' | 'awaiting' | 'none' | null;
  readonly issuedAt: boolean;
  readonly toBuyer: 'after-ksef' | 'held' | 'emailed' | 'not-sent' | null;
  readonly warehouse: 'released' | 'not-released' | null;
}

export interface SalesDocumentCardCallout {
  readonly tone: DocumentCardTone;
  readonly key: SalesDocumentCardStage | 'receiptFinal';
  readonly spinner: boolean;
  readonly detailVisible: boolean;
}

export const SalesDocumentCardActionIdValues = [
  'print',
  'view',
  'openOnline',
  'openReceipt',
  'email',
  'emailAgain',
  'resendKsef',
  'downloadXml',
  'downloadUpo',
  'issueCorrection',
  'retry',
  'issueElsewhere',
  'openConnection',
  'checkProvider',
  'openProduct',
  'issueAgain',
  'issueNow',
  'issueByHand',
  'setUpChoice',
  'matchProduct',
  'processWithoutProduct',
  'undoWithoutProduct',
] as const;
export type SalesDocumentCardActionId = (typeof SalesDocumentCardActionIdValues)[number];

export interface SalesDocumentCardAction {
  readonly id: SalesDocumentCardActionId;
  readonly emphasis: 'primary' | 'default';
  readonly overflow: boolean;
  /** Present when the action exists but cannot run yet. */
  readonly disabledReason: 'awaiting-ksef' | null;
}

export interface SalesDocumentCardState {
  readonly stage: SalesDocumentCardStage;
  readonly noun: 'invoice' | 'receipt' | null;
  readonly badge: {
    readonly tone: DocumentCardTone;
    readonly key: SalesDocumentCardStage;
    readonly pulse: boolean;
    /** The invoice sits accepted in KSeF, so its badge says so. */
    readonly ksefAccepted: boolean;
  };
  readonly rail: SalesDocumentCardRail | null;
  readonly facts: SalesDocumentCardFacts;
  readonly callout: SalesDocumentCardCallout | null;
  readonly actions: readonly SalesDocumentCardAction[];
  /** Receipts in the issued stage only. */
  readonly handover: ReceiptHandoverState | null;
  /** The document exists and its details can be listed. */
  readonly hasDocument: boolean;
}
