/**
 * SalesDocumentTemplateWizard (#4437, round 11)
 *
 * The Poland template as three questions - who issues receipts, who issues invoices, and what a
 * business buying under 450 zł gets - instead of a list of rules. Before anything is saved it
 * shows how the waiting orders would split (`POST rules/preview-set`, #4507). Adopting goes
 * through the same overlap guard as the composer: a rule that overlaps one already switched on is
 * saved as a draft, and a non-zero held count is said on the button. The result is two or three
 * rules with a currency condition plus the country's last row set to a receipt.
 *
 * @module features/sales-documents/components
 */
import { useQueries } from '@tanstack/react-query';
import { useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { useApiClient } from '../../../app/api/api-client-provider';
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, renderRich, useMessages, usePlural } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import {
  SALES_DOCUMENT_RULE_OVERLAP_CODE,
  type SalesDocumentChannelRule,
} from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';
import type { SalesDocumentConditionInput } from '../api/sales-document-rules.types';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import { useCreateSalesDocumentRuleMutation } from '../hooks/use-create-sales-document-rule-mutation';
import { useSalesDocumentRuleSetPreviewQuery } from '../hooks/use-sales-document-rule-set-preview-query';
import { useUpsertSalesDocumentCountryDefaultMutation } from '../hooks/use-upsert-sales-document-country-default-mutation';
import { useCountryPhrase } from '../lib/use-country-phrase';
import { useModal } from '../lib/use-modal';
import { useRuleCopy } from '../lib/use-rule-copy';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { DocumentKindChip } from './document-kind-chip';
import type { SalesDocumentLastRowDocument, SalesDocumentLastRowValue } from './sales-document-last-row';
import { SalesDocumentProviderPicker } from './sales-document-provider-picker';
import { CloseGlyph, InvoiceGlyph, ReceiptGlyph, WarningGlyph } from './sales-document-glyphs';
import { SalesDocumentTag } from './sales-document-tag';
import { Seg } from './seg';

/** The simplified-invoice threshold the template is built around, in złoty. */
const THRESHOLD_PLN = '450';
const SOURCE_URL = 'https://ksef.podatki.gov.pl/';
const SOURCE_LABEL = 'ksef.podatki.gov.pl';
type B2b = 'receipt' | 'invoice';

interface TemplateRule {
  key: string;
  conditions: SalesDocumentConditionInput[];
  kind: ConcreteDocumentKind;
  connectionId: string;
  currency: 'PLN' | 'EUR';
  band: 'below' | 'from' | null;
}

/** Two or three rules, each requiring a tax number; every other order of Poland gets a receipt. */
export function templateRules(receiptBy: string, invoiceBy: string, b2b: B2b): TemplateRule[] {
  const tax: SalesDocumentConditionInput = { field: 'buyerHasTaxId', op: 'eq', boolValue: true };
  const cur = (c: 'PLN' | 'EUR'): SalesDocumentConditionInput => ({ field: 'orderCurrency', op: 'eq', stringValue: c });
  const rule = (
    key: string,
    currency: 'PLN' | 'EUR',
    band: TemplateRule['band'],
    kind: ConcreteDocumentKind
  ): TemplateRule => ({
    key,
    currency,
    band,
    kind,
    connectionId: kind === 'invoice' ? invoiceBy : receiptBy,
    conditions: [
      cur(currency),
      tax,
      ...(band === 'below'
        ? [{ field: 'orderTotalGross' as const, op: 'lt' as const, amount: THRESHOLD_PLN, currency: 'PLN' }]
        : band === 'from'
          ? [{ field: 'orderTotalGross' as const, op: 'gte' as const, amount: THRESHOLD_PLN, currency: 'PLN' }]
          : []),
    ],
  });
  return b2b === 'receipt'
    ? [
        rule('pln-lo', 'PLN', 'below', 'fiscal-receipt'),
        rule('pln-hi', 'PLN', 'from', 'invoice'),
        rule('eur', 'EUR', null, 'invoice'),
      ]
    : [rule('pln', 'PLN', null, 'invoice'), rule('eur', 'EUR', null, 'invoice')];
}

export interface SalesDocumentTemplateWizardProps {
  country: string;
  rules: readonly SalesDocumentChannelRule[];
  lastRow: SalesDocumentLastRowValue;
  world: SalesDocumentLastRowDocument | null;
  connections: SalesDocumentConnections;
  onClose: () => void;
  onDone: (message: string, warn?: boolean) => void;
}

export function SalesDocumentTemplateWizard({
  country,
  rules,
  lastRow,
  world,
  connections,
  onClose,
  onDone,
}: SalesDocumentTemplateWizardProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const w = copy.template.wizard;
  const plural = usePlural();
  const phrase = useCountryPhrase(country);
  const apiClient = useApiClient();
  const text = useRuleCopy(
    (id) => connections.channelOf(id).connection.name,
    (id) => connections.providerOf(id).connection.name
  );
  const used = [...new Set(rules.map((r) => r.connectionId))];
  // Only an active issuer is preselected: a disabled or lapsed one would issue nothing and hold the orders.
  const live = new Set((connections.query.data ?? []).filter((c) => c.status === 'active').map((c) => c.id));
  const able = connections.providers.filter((p) => live.has(p.id));
  const firstOf = (kind: ConcreteDocumentKind): string =>
    able.find((p) => p.kinds.includes(kind) && used.includes(p.id))?.id ??
    able.find((p) => p.kinds.includes(kind))?.id ??
    '';
  const [receiptBy, setReceiptBy] = useState(() =>
    lastRow.mode === 'document' &&
    lastRow.kind === 'fiscal-receipt' &&
    able.some((p) => p.id === lastRow.connectionId)
      ? lastRow.connectionId
      : firstOf('fiscal-receipt')
  );
  const [invoiceBy, setInvoiceBy] = useState(() => firstOf('invoice'));
  const [b2b, setB2b] = useState<B2b>('receipt');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  useModal(box, '#sd-tpl-t', onClose);
  const create = useCreateSalesDocumentRuleMutation();
  const upsert = useUpsertSalesDocumentCountryDefaultMutation();

  const ready = !!receiptBy && !!invoiceBy;
  const fresh = templateRules(receiptBy, invoiceBy, b2b);
  const today = new Date().toISOString().slice(0, 10);
  const activeIds = new Set(rules.filter((r) => r.status === 'active').map((r) => r.id));
  const overlaps = useQueries({
    queries: fresh.map((r) => {
      const input = { country, conditions: r.conditions, effectiveFrom: today };
      return {
        queryKey: salesDocumentRulesQueryKeys.overlapCheck(input),
        queryFn: () => apiClient.salesDocumentRules.checkRuleOverlap(input),
        enabled: ready,
      };
    }),
  });
  // An undecided answer is treated as a collision: the guard on create decides, and a draft is safe.
  const clashing = new Set(
    fresh
      .filter((_, i) => {
        const v = overlaps[i]?.data;
        return !!v && [...v.overlapping, ...v.undecided].some((o) => activeIds.has(o.ruleId));
      })
      .map((r) => r.key)
  );
  const checked = overlaps.every((q) => q.data || q.isError);
  const toActive = fresh.filter((r) => !clashing.has(r.key));
  const preview = useSalesDocumentRuleSetPreviewQuery(
    {
      country,
      rules: toActive.map((r) => ({ conditions: r.conditions, documentKind: r.kind, connectionId: r.connectionId })),
      lastRow: { mode: 'document', documentKind: 'fiscal-receipt', connectionId: receiptBy },
    },
    ready && checked
  );
  const sum = (pick: (o: { outcome: string; documentKind: string | null }) => boolean): number =>
    preview.data?.outcomes.filter(pick).reduce((n, o) => n + o.count, 0) ?? 0;
  const nReceipt = sum((o) => o.outcome === 'document' && o.documentKind === 'fiscal-receipt');
  const nInvoice = sum((o) => o.outcome === 'document' && o.documentKind === 'invoice');
  const nHeld = sum((o) => o.outcome === 'held');
  const nDrafts = fresh.length - toActive.length;

  const kindLower = (k: ConcreteDocumentKind): string =>
    (k === 'invoice' ? copy.common.kind.invoice : copy.common.kind.receipt).toLowerCase();
  const receiptName = receiptBy ? connections.providerOf(receiptBy).connection.name : '';
  const nowValue =
    lastRow.mode === 'document'
      ? `${kindLower(lastRow.kind)}, ${connections.providerOf(lastRow.connectionId).connection.name}`
      : lastRow.mode === 'hold'
        ? w.nowHold
        : world
          ? interpolate(w.nowInheritWith, { kind: kindLower(world.kind) })
          : w.nowInherit;
  const unchanged = lastRow.mode === 'document' && lastRow.kind === 'fiscal-receipt' && lastRow.connectionId === receiptBy;
  const lineOf = (r: TemplateRule): string =>
    interpolate(w.line, {
      currency: r.currency === 'EUR' ? w.currencyEur : w.currencyPln,
      amount:
        r.band === 'below'
          ? interpolate(w.amountBelow, { amount: text.money(THRESHOLD_PLN) })
          : r.band === 'from'
            ? interpolate(w.amountFrom, { amount: text.money(THRESHOLD_PLN) })
            : '',
    });

  const adopt = async (): Promise<void> => {
    setBusy(true);
    let drafts = 0;
    try {
      for (const r of fresh) {
        const input = {
          country,
          conditions: r.conditions,
          documentKind: r.kind,
          connectionId: r.connectionId,
          effectiveFrom: today,
        };
        const asDraft = clashing.has(r.key);
        try {
          await create.mutateAsync({ ...input, status: asDraft ? 'draft' : 'active' });
          if (asDraft) drafts += 1;
        } catch (error) {
          // The server's guard is the authority: a collision it finds is saved as a draft, as the composer does.
          if (!(error instanceof ApiError && error.code === SALES_DOCUMENT_RULE_OVERLAP_CODE)) throw error;
          await create.mutateAsync({ ...input, status: 'draft' });
          drafts += 1;
        }
      }
      await upsert.mutateAsync({ country, mode: 'document', documentKind: 'fiscal-receipt', connectionId: receiptBy });
      const parts = [
        plural(fresh.length, w.adopted),
        drafts ? plural(drafts, w.adoptedDrafts) : '',
      ].join('');
      onDone(`${parts}. ${nHeld ? plural(nHeld, w.adoptedHeld) : w.adoptedNone}`);
    } catch (error) {
      onDone(describeApiError(error, 'sales-documents'), true);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="sd-root">
      <div
        className="sd-scrim"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <aside ref={box} className="sd-drawer sd-tplw" role="dialog" aria-modal="true" aria-labelledby="sd-tpl-t">
          <header className="sd-drawer__head">
            <div>
              <h2 id="sd-tpl-t" tabIndex={-1}>
                {w.title}
              </h2>
              <p>{w.lead}</p>
            </div>
            <button type="button" className="sd-link sd-linkbtn sd-drawer__cancel" onClick={onClose}>
              {copy.common.cancel}
            </button>
            <button type="button" className="sd-icon-btn" onClick={onClose} aria-label={copy.common.close}>
              <CloseGlyph size={18} />
            </button>
          </header>
          <div className="sd-drawer__body">
            <section className="sd-step sd-q">
              <h3>
                <span className="sd-q__n" aria-hidden="true">
                  1
                </span>
                {w.q1}
              </h3>
              {connections.providers.some((p) => p.kinds.includes('fiscal-receipt')) ? (
                <SalesDocumentProviderPicker
                  kind="fiscal-receipt"
                  value={receiptBy}
                  onChange={setReceiptBy}
                  connections={connections}
                  used={used}
                />
              ) : (
                <p className="sd-help">{interpolate(w.noProvider, { kind: copy.common.kindPlural.receipt.toLowerCase() })}</p>
              )}
            </section>
            <section className="sd-step sd-q">
              <h3>
                <span className="sd-q__n" aria-hidden="true">
                  2
                </span>
                {w.q2}
              </h3>
              {connections.providers.some((p) => p.kinds.includes('invoice')) ? (
                <SalesDocumentProviderPicker
                  kind="invoice"
                  value={invoiceBy}
                  onChange={setInvoiceBy}
                  connections={connections}
                  used={used}
                />
              ) : (
                <p className="sd-help">{interpolate(w.noProvider, { kind: copy.common.kindPlural.invoice.toLowerCase() })}</p>
              )}
            </section>
            <section className="sd-step sd-q">
              <h3>
                <span className="sd-q__n" aria-hidden="true">
                  3
                </span>
                {w.q3}
              </h3>
              <Seg
                label={w.q3Label}
                value={b2b}
                onChange={setB2b}
                options={[
                  [
                    'receipt',
                    <>
                      <ReceiptGlyph size={16} />
                      {w.b2bReceipt}
                    </>,
                  ],
                  [
                    'invoice',
                    <>
                      <InvoiceGlyph size={16} />
                      {w.b2bInvoice}
                    </>,
                  ],
                ]}
              />
              <p className="sd-help">{w.q3Help}</p>
            </section>
            <section className="sd-step sd-tplw__out">
              <h3>{w.result}</h3>
              <ol className="sd-tplw__rules">
                {fresh.map((r) => (
                  <li key={r.key} className={clashing.has(r.key) ? 'is-draft' : undefined}>
                    <span>{lineOf(r)}</span>
                    <span className="sd-tplw__doc">
                      <DocumentKindChip kind={r.kind} size="sm" />
                      <span className="sd-dec__prov">
                        {r.kind === 'fiscal-receipt' && b2b === 'receipt' ? w.withTaxNumber : ''}
                        {r.connectionId ? connections.providerOf(r.connectionId).connection.name : ''}
                      </span>
                    </span>
                    {clashing.has(r.key) ? <SalesDocumentTag tone="draft">{w.asDraft}</SalesDocumentTag> : null}
                  </li>
                ))}
                <li className="sd-tplw__rest">
                  <span>{interpolate(copy.market.lastRow.title, { from: phrase.from })}</span>
                  <span className="sd-tplw__doc">
                    <DocumentKindChip kind="fiscal-receipt" size="sm" />
                    <span className="sd-dec__prov">{receiptName}</span>
                  </span>
                  {!unchanged ? <small>{interpolate(w.now, { value: nowValue })}</small> : null}
                </li>
              </ol>
              {clashing.size ? (
                <p className="sd-tplw__clash">
                  <WarningGlyph size={16} />
                  {plural(clashing.size, w.clash)}
                </p>
              ) : null}
              <div className={['sd-tplw__preview', nHeld ? 'is-held' : ''].filter(Boolean).join(' ')} role="status">
                {preview.data ? (
                  <>
                    <b>{plural(preview.data.total, w.previewHead)}</b>
                    <span>
                      {w.previewReceipt} <em>{nReceipt}</em>
                    </span>
                    <span>
                      {w.previewInvoice} <em>{nInvoice}</em>
                    </span>
                    <span className={nHeld ? 'sd-held-txt' : undefined}>
                      {w.previewHeld} <em>{nHeld}</em>
                    </span>
                  </>
                ) : (
                  <b>{preview.isError ? w.previewError : w.previewCounting}</b>
                )}
              </div>
              <p className="sd-help">{w.help}</p>
              <p className="sd-foot-note">
                {renderRich(
                  copy.template.source,
                  {
                    link: (chunk) => (
                      <a className="sd-link" href={SOURCE_URL} target="_blank" rel="noreferrer">
                        {chunk}
                      </a>
                    ),
                  },
                  { source: SOURCE_LABEL }
                )}
              </p>
            </section>
          </div>
          <footer className="sd-drawer__foot">
            <span className="sd-sp" />
            <Button tone="secondary" className="sd-foot-cancel" onClick={onClose}>
              {copy.common.cancel}
            </Button>
            <Button
              tone={nHeld ? 'danger' : 'primary'}
              disabled={!ready || busy || !preview.data}
              onClick={() => void adopt()}
            >
              {nHeld
                ? plural(nHeld, w.adoptHeld)
                : `${plural(fresh.length, w.adopt)}${nDrafts ? plural(nDrafts, w.adoptDrafts) : ''}`}
            </Button>
          </footer>
        </aside>
      </div>
    </div>,
    document.body
  );
}
