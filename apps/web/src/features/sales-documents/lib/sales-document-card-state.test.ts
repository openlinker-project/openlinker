import { describe, expect, it } from 'vitest';
import { CardRoleValues, type CardRole } from '../../../shared/types/card-role.types';
import { resolveSalesDocumentCardState } from './sales-document-card-state';
import {
  SalesDocumentCardStageValues,
  type SalesDocumentCardInput,
  type SalesDocumentCardStage,
} from './sales-document-card-state.types';

function input(over: Partial<SalesDocumentCardInput> = {}): SalesDocumentCardInput {
  return {
    surface: 'order',
    kind: 'invoice',
    status: 'issued',
    documentNumber: 'FV/1',
    ksefNumber: null,
    regulatoryStatus: null,
    ksefTracked: false,
    printable: true,
    verificationUrl: null,
    receiptHandover: null,
    receiptLink: 'idle',
    blockReason: null,
    unresolvedReason: null,
    providerPlatformType: 'infakt',
    mailed: null,
    warehouseRelease: null,
    gift: false,
    role: 'operator',
    ...over,
  };
}

const KSEF = { ksefTracked: true, providerPlatformType: 'ksef' } as const;

const FOR_STAGE: Record<SalesDocumentCardStage, Partial<SalesDocumentCardInput>> = {
  issuing: { status: 'issuing' },
  waiting: { ...KSEF, regulatoryStatus: 'submitted' },
  issued: {},
  link: { printable: false, verificationUrl: 'https://ksef.example/x' },
  notPrintable: { printable: false },
  ksefRejected: { ...KSEF, regulatoryStatus: 'rejected' },
  rejected: { status: 'rejected' },
  doubt: { status: 'in-doubt' },
  blocked: { kind: 'none', status: 'absent', blockReason: 'missing-tax-rate' },
  none: { kind: 'none', status: 'absent' },
  batch: { kind: 'none', status: 'absent', blockReason: 'trigger-model-batched' },
  request: { kind: 'none', status: 'absent', blockReason: 'trigger-model-manual' },
  unknown: { kind: 'unknown', status: 'unrecognised' },
  unmatched: { kind: 'none', status: 'absent', unmatched: 'awaiting' },
  checking: { kind: 'none', status: 'absent', unmatched: 'checking' },
};

const ids = (over: Partial<SalesDocumentCardInput>): string[] =>
  resolveSalesDocumentCardState(input(over)).actions.map((a) => a.id);

describe('resolveSalesDocumentCardState', () => {
  describe('a line with no catalogue product (#4461)', () => {
    it('should state the product as the reason and offer the two ways out', () => {
      const state = resolveSalesDocumentCardState(
        input({ kind: 'unknown', status: 'absent', unmatched: 'awaiting', role: 'admin' }),
      );
      expect(state.stage).toBe('unmatched');
      expect(state.facts.why).toBe('unmatched');
      expect(state.actions.map((a) => a.id)).toEqual(['matchProduct', 'processWithoutProduct']);
    });

    it('should never say no rule matches for an order waiting for a product', () => {
      const state = resolveSalesDocumentCardState(
        input({ kind: 'none', status: 'absent', unmatched: 'awaiting' }),
      );
      expect(state.facts.why).not.toBe('no-rule');
    });

    it('should give a read-only role the state without the actions', () => {
      expect(ids({ kind: 'none', status: 'absent', unmatched: 'awaiting', role: 'viewer' })).toEqual([]);
    });

    it('should offer the undo while no document exists, and not once one does', () => {
      expect(
        ids({ kind: 'invoice', status: 'absent', blockReason: 'trigger-model-manual', unmatched: 'accepted' }),
      ).toContain('undoWithoutProduct');
      expect(ids({ kind: 'invoice', status: 'issued', unmatched: 'accepted' })).not.toContain(
        'undoWithoutProduct',
      );
      expect(ids({ kind: 'invoice', status: 'issuing', unmatched: 'accepted' })).not.toContain(
        'undoWithoutProduct',
      );
    });
  });

  it.each(SalesDocumentCardStageValues)('should reach the %s stage from its own input', (stage) => {
    expect(resolveSalesDocumentCardState(input(FOR_STAGE[stage])).stage).toBe(stage);
  });

  it.each([
    [{ kind: 'unknown', status: 'issued' }],
    [{ kind: 'invoice', status: 'unrecognised' }],
    [{ kind: 'fiscal-receipt', status: 'unrecognised' }],
  ] as [Partial<SalesDocumentCardInput>][])(
    'should resolve an unknown kind or status (%#) to unknown and never to none',
    (over) => {
      const state = resolveSalesDocumentCardState(input(over));
      expect(state.stage).toBe('unknown');
      expect(state.hasDocument).toBe(false);
    },
  );

  describe('KSeF', () => {
    it.each([
      ['pending-submission', 'waiting'],
      ['submitted', 'waiting'],
      ['cleared', 'waiting'],
      ['accepted', 'issued'],
      ['rejected', 'ksefRejected'],
    ] as const)('should read regulatory status %s of a tracked invoice as %s', (regulatoryStatus, stage) => {
      expect(resolveSalesDocumentCardState(input({ ...KSEF, regulatoryStatus })).stage).toBe(stage);
    });

    it('should not hold back an invoice that KSeF does not track', () => {
      expect(
        resolveSalesDocumentCardState(input({ regulatoryStatus: 'not-applicable' })).stage,
      ).toBe('issued');
    });

    it('should never show an invoice that was not sent to KSeF as accepted there (#4702)', () => {
      const state = resolveSalesDocumentCardState(
        input({ ...KSEF, regulatoryStatus: 'not-applicable', ksefNumber: null }),
      );
      expect(state.rail).toBeNull();
      expect(state.facts.ksefNumber).toBe('none');
      expect(state.actions.map((action) => action.id)).not.toContain('downloadUpo');
    });

    it('should draw the rail at the step the clearance has reached', () => {
      const at = (over: Partial<SalesDocumentCardInput>): number | undefined =>
        resolveSalesDocumentCardState(input({ ...KSEF, ...over })).rail?.at;
      expect(at({ status: 'issuing' })).toBe(0);
      expect(at({ regulatoryStatus: 'submitted' })).toBe(1);
      expect(at({ regulatoryStatus: 'rejected' })).toBe(1);
      expect(at({ regulatoryStatus: 'accepted' })).toBe(3);
    });

    it('should stop the rail on a rejection and draw none for non-KSeF or held states', () => {
      expect(resolveSalesDocumentCardState(input({ ...KSEF, regulatoryStatus: 'rejected' })).rail?.stop).toEqual({
        tone: 'err',
        key: 'rejected',
      });
      expect(resolveSalesDocumentCardState(input()).rail).toBeNull();
      for (const stage of ['blocked', 'rejected', 'doubt', 'batch', 'request', 'none', 'unknown'] as const) {
        expect(resolveSalesDocumentCardState(input({ ...KSEF, ...FOR_STAGE[stage] })).rail).toBeNull();
      }
    });

    it('should say KSeF accepted the invoice only when the clearance says so', () => {
      expect(resolveSalesDocumentCardState(input({ ...KSEF, regulatoryStatus: 'accepted' })).badge.ksefAccepted).toBe(true);
      expect(resolveSalesDocumentCardState(input({ ...KSEF, regulatoryStatus: null })).badge.ksefAccepted).toBe(false);
    });

    it('should show the KSeF number, or say it is awaited', () => {
      const f = (over: Partial<SalesDocumentCardInput>): string | null =>
        resolveSalesDocumentCardState(input({ ...KSEF, ...over })).facts.ksefNumber;
      expect(f({ regulatoryStatus: 'accepted', ksefNumber: '5265877635-20260101-AB' })).toBe('value');
      expect(f({ regulatoryStatus: 'submitted' })).toBe('awaiting');
      expect(f({ regulatoryStatus: 'rejected' })).toBe('none');
      expect(resolveSalesDocumentCardState(input()).facts.ksefNumber).toBeNull();
    });

    it('should say nothing about the buyer email when the send history was not read', () => {
      expect(resolveSalesDocumentCardState(input({ mailed: null })).facts.toBuyer).toBeNull();
      expect(resolveSalesDocumentCardState(input({ mailed: false })).facts.toBuyer).toBe('not-sent');
      expect(resolveSalesDocumentCardState(input({ mailed: true })).facts.toBuyer).toBe('emailed');
    });

    it('should hold the buyer email until KSeF accepts', () => {
      expect(resolveSalesDocumentCardState(input({ ...KSEF, regulatoryStatus: 'submitted' })).facts.toBuyer).toBe('after-ksef');
      expect(resolveSalesDocumentCardState(input({ ...KSEF, regulatoryStatus: 'rejected' })).facts.toBuyer).toBe('held');
    });
  });

  describe('absent document', () => {
    it.each([
      ['trigger-model-batched', 'batch'],
      ['trigger-model-manual', 'request'],
      ['missing-tax-rate', 'blocked'],
      ['unresolved-routing', 'none'],
      [null, 'none'],
    ] as const)('should read block reason %s as %s', (blockReason, stage) => {
      expect(
        resolveSalesDocumentCardState(input({ kind: 'none', status: 'absent', blockReason })).stage,
      ).toBe(stage);
    });

    it('should name an invoice for a request-only shop and no noun for none', () => {
      expect(resolveSalesDocumentCardState(input(FOR_STAGE.request)).noun).toBe('invoice');
      expect(resolveSalesDocumentCardState(input(FOR_STAGE.none)).noun).toBeNull();
    });
  });

  describe('receipt handover', () => {
    const receipt = (over: Partial<SalesDocumentCardInput>): ReturnType<typeof resolveSalesDocumentCardState> =>
      resolveSalesDocumentCardState(
        input({ kind: 'fiscal-receipt', providerPlatformType: 'eparagony', ...over }),
      );

    it.each([
      [{ receiptHandover: 'document' }, 'print'],
      [{ receiptHandover: 'link', receiptLink: 'ready' }, 'link'],
      [{ receiptHandover: 'link', receiptLink: 'loading' }, 'linkWait'],
      [{ receiptHandover: 'link', receiptLink: 'failed' }, 'linkFail'],
      [{ receiptHandover: 'link', receiptLink: 'missing' }, 'noLink'],
      [{ receiptHandover: null }, null],
    ] as [Partial<SalesDocumentCardInput>, string | null][])('should resolve %# to %s', (over, expected) => {
      expect(receipt(over).handover).toBe(expected);
    });

    it('should carry no handover on an invoice or on a receipt that is not registered', () => {
      expect(resolveSalesDocumentCardState(input({ receiptHandover: 'document' })).handover).toBeNull();
      expect(receipt({ status: 'issuing', receiptHandover: 'document' }).handover).toBeNull();
    });

    it('should explain that a registered receipt is final', () => {
      expect(receipt({}).callout?.key).toBe('receiptFinal');
    });

    it('should never offer a correction on a receipt', () => {
      expect(receipt({}).actions.map((a) => a.id)).not.toContain('issueCorrection');
    });
  });

  describe('panel actions by role', () => {
    it('should offer an operator the issued-invoice actions in order', () => {
      expect(ids({})).toEqual(['print', 'view', 'email', 'issueCorrection']);
    });

    it('should put the corrections, XML and UPO in the overflow menu', () => {
      const state = resolveSalesDocumentCardState(
        input({ ...KSEF, regulatoryStatus: 'accepted' }),
      );
      expect(state.actions.filter((a) => a.overflow).map((a) => a.id)).toEqual([
        'downloadXml',
        'downloadUpo',
        'issueCorrection',
      ]);
    });

    it('should disable email while KSeF has not accepted, with the reason', () => {
      const email = resolveSalesDocumentCardState(
        input({ ...KSEF, regulatoryStatus: 'submitted' }),
      ).actions.find((a) => a.id === 'email');
      expect(email?.disabledReason).toBe('awaiting-ksef');
    });

    it('should offer a resend, not a print, on a KSeF rejection', () => {
      expect(ids({ ...KSEF, regulatoryStatus: 'rejected' })).toEqual(['resendKsef', 'view', 'downloadXml', 'issueCorrection']);
    });

    it('should offer send again once the buyer was already mailed', () => {
      expect(ids({ mailed: true })).toContain('emailAgain');
    });

    it('should offer retry and another connection on a rejection, settings to an admin only', () => {
      expect(ids({ status: 'rejected' })).toEqual(['retry', 'issueElsewhere']);
      expect(ids({ status: 'rejected', role: 'admin' })).toEqual(['retry', 'issueElsewhere', 'openConnection']);
    });

    it('should offer a provider check for a document in doubt, receipt or invoice', () => {
      expect(ids({ kind: 'fiscal-receipt', status: 'in-doubt' })).toEqual(['checkProvider']);
      expect(ids({ status: 'in-doubt' })).toEqual(['checkProvider']);
    });

    it('should offer the held-document, batch and request actions', () => {
      expect(ids(FOR_STAGE.blocked)).toEqual(['openProduct', 'issueAgain']);
      expect(ids(FOR_STAGE.batch)).toEqual(['issueNow']);
      expect(resolveSalesDocumentCardState(input(FOR_STAGE.request)).actions[0]).toMatchObject({
        id: 'issueNow',
        emphasis: 'primary',
      });
    });

    it('should offer issuing by hand to an admin only', () => {
      expect(ids({ ...FOR_STAGE.none, role: 'admin' })).toEqual(['issueByHand', 'setUpChoice']);
      expect(ids(FOR_STAGE.none)).toEqual([]);
    });

    it.each(['packer', 'viewer'] as const)('should offer %s no office action at all', (role) => {
      for (const stage of SalesDocumentCardStageValues) {
        expect(ids({ ...FOR_STAGE[stage], role })).toEqual([]);
      }
    });
  });

  describe('bench actions', () => {
    const bench = (over: Partial<SalesDocumentCardInput>): string[] =>
      ids({ surface: 'bench', role: 'packer', ...over });

    it('should print an issued invoice, but not for a gift order', () => {
      expect(bench({})).toEqual(['print']);
      expect(bench({ gift: true })).toEqual([]);
    });

    it('should open a link-only invoice online and offer nothing for the rest', () => {
      expect(bench(FOR_STAGE.link)).toEqual(['openOnline']);
      for (const stage of ['issuing', 'waiting', 'notPrintable', 'rejected', 'doubt', 'none'] as const) {
        expect(bench(FOR_STAGE[stage])).toEqual([]);
      }
    });

    it('should print a paper receipt and open a linked one', () => {
      expect(bench({ kind: 'fiscal-receipt', receiptHandover: 'document' })).toEqual(['print']);
      expect(bench({ kind: 'fiscal-receipt', receiptHandover: 'link', receiptLink: 'ready' })).toEqual(['openReceipt']);
      expect(bench({ kind: 'fiscal-receipt', receiptHandover: 'link', receiptLink: 'failed' })).toEqual([]);
    });
  });

  describe('callout', () => {
    it('should hide the provider text from every role but the office', () => {
      const visible = (role: CardRole): boolean | undefined =>
        resolveSalesDocumentCardState(input({ status: 'rejected', role })).callout?.detailVisible;
      for (const role of CardRoleValues) expect(visible(role)).toBe(role === 'operator' || role === 'admin');
    });

    it('should spin while the document is being made or awaited', () => {
      expect(resolveSalesDocumentCardState(input(FOR_STAGE.issuing)).callout?.spinner).toBe(true);
      expect(resolveSalesDocumentCardState(input(FOR_STAGE.waiting)).callout?.spinner).toBe(true);
      expect(resolveSalesDocumentCardState(input()).callout).toBeNull();
    });
  });

  describe('facts', () => {
    it('should show the warehouse release of an issued invoice, and nothing when it does not apply', () => {
      const w = (warehouseRelease: SalesDocumentCardInput['warehouseRelease']): string | null =>
        resolveSalesDocumentCardState(input({ warehouseRelease })).facts.warehouse;
      expect(w('released')).toBe('released');
      expect(w('not-released')).toBe('not-released');
      expect(w('not-applicable')).toBeNull();
      expect(w(null)).toBeNull();
    });

    it('should say there is no rule when no document is made', () => {
      expect(resolveSalesDocumentCardState(input(FOR_STAGE.none)).facts.why).toBe('no-rule');
      expect(resolveSalesDocumentCardState(input()).facts.why).toBe('rule');
    });
  });
});
