/**
 * Sales document card state resolver
 *
 * The one place that decides which state an order's sales document is in, what
 * its badge, KSeF rail, facts and callout say and which actions a role may
 * take. The bench card and the order-detail card both read it, so they cannot
 * disagree about the same order. Pure: no hooks, no i18n, only copy keys out.
 *
 * @module apps/web/src/features/sales-documents/lib
 */
import { isOfficeRole } from '../../../shared/types/card-role.types';
import {
  KsefRailStepValues,
  type DocumentCardTone,
  type ReceiptHandoverState,
  type SalesDocumentCardAction,
  type SalesDocumentCardActionId,
  type SalesDocumentCardCallout,
  type SalesDocumentCardFacts,
  type SalesDocumentCardInput,
  type SalesDocumentCardRail,
  type SalesDocumentCardStage,
  type SalesDocumentCardState,
} from './sales-document-card-state.types';

const BADGE: Record<SalesDocumentCardStage, { tone: DocumentCardTone; pulse: boolean }> = {
  issuing: { tone: 'wait', pulse: true },
  waiting: { tone: 'wait', pulse: true },
  issued: { tone: 'ok', pulse: false },
  link: { tone: 'ok', pulse: false },
  notPrintable: { tone: 'off', pulse: false },
  ksefRejected: { tone: 'err', pulse: false },
  rejected: { tone: 'err', pulse: false },
  doubt: { tone: 'warn', pulse: false },
  blocked: { tone: 'warn', pulse: false },
  none: { tone: 'off', pulse: false },
  batch: { tone: 'off', pulse: false },
  request: { tone: 'off', pulse: false },
  unknown: { tone: 'off', pulse: false },
  unmatched: { tone: 'warn', pulse: false },
  checking: { tone: 'wait', pulse: true },
};

/** Stages where a document exists and carries a number, a date and details. */
const HAS_DOCUMENT: ReadonlySet<SalesDocumentCardStage> = new Set([
  'issued',
  'waiting',
  'link',
  'notPrintable',
  'ksefRejected',
]);

/** Stages that draw no KSeF rail even for a KSeF-tracked invoice. */
const RAILLESS: ReadonlySet<SalesDocumentCardStage> = new Set([
  'blocked',
  'rejected',
  'doubt',
  'batch',
  'request',
  'none',
  'unknown',
  'unmatched',
  'checking',
]);

function absentStage(input: SalesDocumentCardInput): SalesDocumentCardStage {
  switch (input.blockReason) {
    case 'trigger-model-batched':
      return 'batch';
    case 'trigger-model-manual':
      return 'request';
    case 'missing-tax-rate':
      return 'blocked';
    default:
      return 'none';
  }
}

function issuedStage(input: SalesDocumentCardInput): SalesDocumentCardStage {
  if (input.kind === 'fiscal-receipt') return 'issued';
  const printStage: SalesDocumentCardStage = input.printable
    ? 'issued'
    : input.verificationUrl !== null
      ? 'link'
      : 'notPrintable';
  if (!input.ksefTracked) return printStage;
  switch (input.regulatoryStatus) {
    case 'rejected':
      return 'ksefRejected';
    case 'accepted':
      return printStage;
    case 'pending-submission':
    case 'submitted':
    case 'cleared':
      return 'waiting';
    case 'not-applicable':
    case null:
      return printStage;
  }
}

function resolveStage(input: SalesDocumentCardInput): SalesDocumentCardStage {
  // #4461: no rule ran, so the kind is unknown too; the product is the reason.
  if (input.unmatched === 'awaiting' && input.status === 'absent') return 'unmatched';
  if (input.unmatched === 'checking' && input.status === 'absent') return 'checking';
  if (input.kind === 'unknown') return 'unknown';
  switch (input.status) {
    case 'unrecognised':
      return 'unknown';
    case 'absent':
      return absentStage(input);
    case 'issuing':
      return 'issuing';
    case 'rejected':
      return 'rejected';
    case 'in-doubt':
      return 'doubt';
    case 'issued':
      return issuedStage(input);
  }
}

function resolveRail(
  input: SalesDocumentCardInput,
  stage: SalesDocumentCardStage,
): SalesDocumentCardRail | null {
  if (input.kind !== 'invoice' || !input.ksefTracked || RAILLESS.has(stage)) return null;
  const at = stage === 'issuing' ? 0 : stage === 'waiting' || stage === 'ksefRejected' ? 1 : 3;
  // Issued, but the provider never sent it to KSeF: the last step would read as accepted (#4702).
  if (at === 3 && input.regulatoryStatus === 'not-applicable') return null;
  return {
    steps: KsefRailStepValues,
    at,
    stop: stage === 'ksefRejected' ? { tone: 'err', key: 'rejected' } : null,
  };
}

function resolveHandover(
  input: SalesDocumentCardInput,
  stage: SalesDocumentCardStage,
): ReceiptHandoverState | null {
  if (input.kind !== 'fiscal-receipt' || stage !== 'issued') return null;
  if (input.receiptHandover === 'document') return 'print';
  if (input.receiptHandover !== 'link') return null;
  switch (input.receiptLink) {
    case 'ready':
      return 'link';
    case 'idle':
    case 'loading':
      return 'linkWait';
    case 'failed':
      return 'linkFail';
    case 'missing':
      return 'noLink';
  }
}

function resolveFacts(
  input: SalesDocumentCardInput,
  stage: SalesDocumentCardStage,
): SalesDocumentCardFacts {
  const known =
    stage !== 'none' && stage !== 'unknown' && stage !== 'unmatched' && stage !== 'checking';
  const has = HAS_DOCUMENT.has(stage);
  const ksefRow = input.kind === 'invoice' && input.ksefTracked && has;
  const toBuyer: SalesDocumentCardFacts['toBuyer'] = !has
    ? null
    : stage === 'waiting' || stage === 'ksefRejected'
      ? stage === 'waiting'
        ? 'after-ksef'
        : 'held'
      : // `null` is "this surface did not read the send history": claiming "not sent"
        // there would be a statement about a history nobody loaded.
        input.mailed === true
        ? 'emailed'
        : input.mailed === false
          ? 'not-sent'
          : null;
  return {
    issuedBy: known,
    why: stage === 'unmatched' || stage === 'checking' ? 'unmatched' : known ? 'rule' : 'no-rule',
    number: known ? (has && input.documentNumber !== null ? 'value' : 'none') : null,
    ksefNumber: ksefRow
      ? stage === 'waiting'
        ? 'awaiting'
        : input.ksefNumber !== null && stage !== 'ksefRejected'
          ? 'value'
          : 'none'
      : null,
    issuedAt: has,
    toBuyer,
    warehouse:
      has && input.kind === 'invoice' && input.warehouseRelease !== null && input.warehouseRelease !== 'not-applicable'
        ? input.warehouseRelease
        : null,
  };
}

const CALLOUT: Partial<Record<SalesDocumentCardStage, { tone: DocumentCardTone; spinner: boolean }>> = {
  issuing: { tone: 'wait', spinner: true },
  waiting: { tone: 'wait', spinner: true },
  ksefRejected: { tone: 'err', spinner: false },
  rejected: { tone: 'err', spinner: false },
  doubt: { tone: 'warn', spinner: false },
  blocked: { tone: 'warn', spinner: false },
  none: { tone: 'off', spinner: false },
  batch: { tone: 'off', spinner: false },
  request: { tone: 'off', spinner: false },
  unknown: { tone: 'off', spinner: false },
  unmatched: { tone: 'warn', spinner: false },
  checking: { tone: 'wait', spinner: true },
};

function resolveCallout(
  input: SalesDocumentCardInput,
  stage: SalesDocumentCardStage,
): SalesDocumentCardCallout | null {
  if (stage === 'issued' && input.kind === 'fiscal-receipt') {
    return { tone: 'off', key: 'receiptFinal', spinner: false, detailVisible: true };
  }
  const entry = CALLOUT[stage];
  if (entry === undefined) return null;
  return {
    tone: entry.tone,
    key: stage,
    spinner: entry.spinner,
    // The provider's own words may carry buyer data: only the office reads them.
    detailVisible: isOfficeRole(input.role),
  };
}

function act(
  id: SalesDocumentCardActionId,
  emphasis: SalesDocumentCardAction['emphasis'] = 'default',
  overflow = false,
  disabledReason: SalesDocumentCardAction['disabledReason'] = null,
): SalesDocumentCardAction {
  return { id, emphasis, overflow, disabledReason };
}

function benchActions(
  input: SalesDocumentCardInput,
  stage: SalesDocumentCardStage,
  handover: ReceiptHandoverState | null,
): SalesDocumentCardAction[] {
  if (input.kind === 'fiscal-receipt') {
    if (handover === 'print') return [act('print', 'primary')];
    if (handover === 'link') return [act('openReceipt')];
    return [];
  }
  if (stage === 'issued') return input.gift ? [] : [act('print', 'primary')];
  if (stage === 'link') return [act('openOnline')];
  return [];
}

function panelActions(
  input: SalesDocumentCardInput,
  stage: SalesDocumentCardStage,
): SalesDocumentCardAction[] {
  if (!isOfficeRole(input.role)) return [];
  const admin = input.role === 'admin';
  const platform = input.providerPlatformType;
  const out: SalesDocumentCardAction[] = [];
  const has = HAS_DOCUMENT.has(stage);

  if (has && stage !== 'link' && stage !== 'notPrintable') {
    if (stage === 'ksefRejected') {
      out.push(act('resendKsef', 'primary'), act('view'));
    } else {
      out.push(act('print', 'primary'), act('view'));
    }
    if (stage !== 'ksefRejected') {
      out.push(
        act(
          input.mailed === true && stage === 'issued' ? 'emailAgain' : 'email',
          'default',
          false,
          stage === 'waiting' ? 'awaiting-ksef' : null,
        ),
      );
    }
    if (platform === 'ksef') out.push(act('downloadXml', 'default', true));
    if (input.ksefTracked && input.regulatoryStatus !== 'not-applicable' && stage === 'issued')
      out.push(act('downloadUpo', 'default', true));
    if (input.kind === 'invoice') out.push(act('issueCorrection', 'default', true));
  } else if (stage === 'link') {
    out.push(act('openOnline', 'primary'), act('email'));
    if (input.kind === 'invoice') out.push(act('issueCorrection', 'default', true));
  } else if (stage === 'notPrintable') {
    out.push(act('email'));
    if (input.kind === 'invoice') out.push(act('issueCorrection', 'default', true));
  }

  switch (stage) {
    case 'rejected':
      out.push(act('retry', 'primary'), act('issueElsewhere'));
      if (admin) out.push(act('openConnection', 'default', true));
      break;
    case 'doubt':
      // A receipt has a provider lookup; for an invoice the action walks the
      // operator through the check. Either way it is the way out of the doubt.
      out.push(act('checkProvider', 'primary'));
      break;
    case 'blocked':
      out.push(act('openProduct', 'primary'), act('issueAgain'));
      break;
    case 'batch':
    case 'request':
      out.push(act('issueNow', stage === 'request' ? 'primary' : 'default'));
      break;
    case 'none':
      if (admin) out.push(act('issueByHand', 'primary'), act('setUpChoice'));
      break;
    case 'unmatched':
      out.push(act('matchProduct', 'primary'), act('processWithoutProduct'));
      break;
    default:
      break;
  }
  // #4461: the decision stands once a document exists or is on its way.
  if (input.unmatched === 'accepted' && !has && stage !== 'issuing') {
    out.push(act('undoWithoutProduct'));
  }
  return out;
}

export function resolveSalesDocumentCardState(
  input: SalesDocumentCardInput,
): SalesDocumentCardState {
  const stage = resolveStage(input);
  const handover = resolveHandover(input, stage);
  const badge = BADGE[stage];
  return {
    stage,
    noun:
      input.kind === 'fiscal-receipt'
        ? 'receipt'
        : input.kind === 'invoice' || stage === 'request'
          ? 'invoice'
          : null,
    badge: {
      tone: badge.tone,
      key: stage,
      pulse: badge.pulse,
      ksefAccepted:
        input.kind === 'invoice' &&
        input.ksefTracked &&
        input.regulatoryStatus === 'accepted' &&
        (stage === 'issued' || stage === 'link' || stage === 'notPrintable'),
    },
    rail: resolveRail(input, stage),
    facts: resolveFacts(input, stage),
    callout: resolveCallout(input, stage),
    actions: input.surface === 'bench' ? benchActions(input, stage, handover) : panelActions(input, stage),
    handover,
    hasDocument: HAS_DOCUMENT.has(stage),
  };
}
