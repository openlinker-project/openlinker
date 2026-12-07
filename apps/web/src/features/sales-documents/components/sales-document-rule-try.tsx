/**
 * SalesDocumentRuleTry (#4437)
 *
 * The composer's "Check on an example" step: five sample orders as chips, the facts by hand behind
 * a disclosure, and the answer - whether the draft rule matches the sample (and which conditions
 * did not, or could not be read), and what the order would get with the draft saved. The answer is
 * the server's dry run; the browser evaluates nothing.
 *
 * @module features/sales-documents/components
 */
import { useState, type ReactElement } from 'react';
import { interpolate, renderRich, useMessages } from '../../../shared/i18n';
import { Select } from '../../../shared/ui/select';
import type { SalesDocumentDecision } from '../api/sales-document-channel.types';
import {
  SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
  type SalesDocumentConditionInput,
  type SalesDocumentDryRunResult,
} from '../api/sales-document-rules.types';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import { useSalesDocumentRuleDryRunQuery } from '../hooks/use-sales-document-rule-dry-run-query';
import { RULE_PAYMENT_METHOD_VALUES } from '../lib/rule-conditions';
import {
  ruleSamples,
  sampleOrderOf,
  toSamplePayment,
  type RuleSample,
  type SampleTri,
} from '../lib/rule-sample';
import type { RuleCopy } from '../lib/use-rule-copy';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { Reveal } from './reveal';
import { ChevronGlyph } from './sales-document-glyphs';
import { Seg } from './seg';

const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ');

/** The draft as the dry run needs it; `null` while the draft is not one the server would take. */
export interface RuleTryCandidate {
  conditions: SalesDocumentConditionInput[];
  documentKind: ConcreteDocumentKind;
  connectionId: string;
}

function SampleFields({
  sample,
  set,
  connections,
}: {
  sample: RuleSample;
  set: (patch: Partial<RuleSample>) => void;
  connections: SalesDocumentConnections;
}): ReactElement {
  const pc = useMessages('sales-documents').perChannel;
  const s = pc.composer.sample;
  return (
    <div className="sd-sample">
      <label className="sd-sf">
        <span>{s.channel}</span>
        <Select value={sample.ch} onChange={(e) => set({ ch: e.target.value })}>
          <option value="">{pc.common.unknownSource}</option>
          {connections.channels.map((c) => (
            <option key={c.id} value={c.id}>
              {c.connection.platformLabel
                ? `${c.connection.name} (${c.connection.platformLabel})`
                : c.connection.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="sd-sf">
        <span>{s.amount}</span>
        <span className="sd-input">
          <input
            inputMode="decimal"
            value={sample.total}
            onChange={(e) => set({ total: e.target.value })}
          />
          <Seg
            label={s.currency}
            value={sample.cur}
            onChange={(v) => set({ cur: v })}
            options={[
              ['PLN', pc.common.currencySign.PLN],
              ['EUR', pc.common.currencySign.EUR],
            ]}
          />
        </span>
      </label>
      <div className="sd-sf">
        <span>{s.taxId}</span>
        <Seg<SampleTri>
          label={s.taxId}
          value={sample.tax}
          onChange={(v) => set({ tax: v })}
          options={[
            ['yes', s.taxGiven],
            ['no', s.taxNotGiven],
            ['unknown', s.taxUnknown],
          ]}
        />
      </div>
      <div className="sd-sf">
        <span>{s.wantsInvoice}</span>
        <Seg<SampleTri>
          label={s.wantsInvoice}
          value={sample.wants}
          onChange={(v) => set({ wants: v })}
          options={[
            ['yes', s.yes],
            ['no', s.no],
            ['unknown', s.unknown],
          ]}
        />
      </div>
      <label className="sd-sf sd-sf--wide">
        <span>{s.payment}</span>
        <Select value={sample.pay} onChange={(e) => set({ pay: toSamplePayment(e.target.value) })}>
          <option value="">{s.paymentUnknown}</option>
          {RULE_PAYMENT_METHOD_VALUES.map((p) => (
            <option key={p} value={p}>
              {pc.common.payment[p]}
            </option>
          ))}
        </Select>
      </label>
    </div>
  );
}

/**
 * What the order gets with the draft saved. Editing an ACTIVE rule, the server still holds its old
 * version, so a sample both versions match reads as two rules colliding; the old one is replaced on
 * save, so that pair is read as the draft's own route.
 */
function decisionOf(
  result: SalesDocumentDryRunResult,
  candidate: RuleTryCandidate,
  editingId: string | null
): SalesDocumentDecision {
  const trace = result.trace;
  if (trace) {
    const matched = trace.rules.filter((r) => r.matched).map((r) => r.ruleId);
    const onlySelf =
      editingId !== null &&
      trace.decision.kind === 'unresolved' &&
      matched.length === 2 &&
      matched.includes(SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID) &&
      matched.includes(editingId);
    return onlySelf
      ? {
          kind: 'route',
          documentKind: candidate.documentKind,
          connectionId: candidate.connectionId,
        }
      : trace.decision;
  }
  if (result.kind === 'unresolved') return { kind: 'unresolved', reason: result.reason ?? '' };
  return {
    kind: 'route',
    documentKind: result.documentKind === 'invoice' ? 'invoice' : 'fiscal-receipt',
    connectionId: result.connectionId ?? '',
  };
}

export interface SalesDocumentRuleTryProps {
  country: string;
  candidate: RuleTryCandidate | null;
  /** The rule being edited; its saved version is replaced on save. */
  editingId: string | null;
  connections: SalesDocumentConnections;
  text: RuleCopy;
}

export function SalesDocumentRuleTry({
  country,
  candidate,
  editingId,
  connections,
  text,
}: SalesDocumentRuleTryProps): ReactElement {
  const pc = useMessages('sales-documents').perChannel;
  const c = pc.composer;
  const samples = ruleSamples(connections.channels.map((ch) => ch.id));
  const [sample, setSample] = useState<RuleSample>(() => samples[0]);
  const [manual, setManual] = useState(false);
  const dryRun = useSalesDocumentRuleDryRunQuery(
    {
      country,
      conditions: candidate?.conditions ?? [],
      documentKind: candidate?.documentKind ?? 'invoice',
      connectionId: candidate?.connectionId ?? '',
      sampleOrder: sampleOrderOf(sample, country),
    },
    candidate !== null
  );
  const label = (s: RuleSample): string =>
    [
      s.ch ? connections.channelOf(s.ch).connection.name : pc.common.unknownSource,
      s.tax === 'yes' ? c.withTaxId : s.tax === 'no' ? c.withoutTaxId : c.taxIdUnknown,
      text.money(Number(s.total.replace(',', '.')) || 0, s.cur),
    ].join(', ');

  const result = dryRun.query.data;
  const own = result?.trace?.rules.find(
    (r) => r.ruleId === SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID
  );
  const hits = own?.matched ?? false;
  const fields = (r: 'no' | 'unknown'): string =>
    (own?.conditions ?? [])
      .filter((x) => x.result === r)
      .map(
        (x) => (pc.common.fieldInSentence as Readonly<Record<string, string>>)[x.field] ?? x.field
      )
      .join(', ');
  const why = [
    fields('no') && interpolate(c.try.mismatch, { fields: fields('no') }),
    fields('unknown') && interpolate(c.try.unknown, { fields: fields('unknown') }),
  ]
    .filter(Boolean)
    .join('; ');
  const decision = result && candidate ? decisionOf(result, candidate, editingId) : null;

  return (
    <section className="sd-step sd-step--try">
      <h3>{c.step.try}</h3>
      <div className="sd-presets" role="group" aria-label={c.try.presetsAria}>
        {samples.map((s) => {
          const on = JSON.stringify(s) === JSON.stringify(sample);
          return (
            <button
              key={JSON.stringify(s)}
              type="button"
              className={cx('sd-chip-btn', on && 'is-on')}
              aria-pressed={on}
              onClick={() => setSample(s)}
            >
              {label(s)}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="sd-disclose"
        aria-expanded={manual}
        onClick={() => setManual((v) => !v)}
      >
        <ChevronGlyph size={14} />
        {c.try.manual}
      </button>
      <Reveal open={manual}>
        <SampleFields
          sample={sample}
          set={(patch) => setSample((x) => ({ ...x, ...patch }))}
          connections={connections}
        />
      </Reveal>
      {candidate === null ? null : dryRun.query.isError && !result ? (
        <p className="sd-help">
          {c.try.error}{' '}
          <button
            type="button"
            className="sd-link sd-linkbtn"
            onClick={() => void dryRun.query.refetch()}
          >
            {c.status.retry}
          </button>
        </p>
      ) : decision ? (
        <div
          className="sd-try"
          key={`${hits}:${decision.kind === 'unresolved' ? 'held' : `${decision.documentKind}:${decision.connectionId}`}`}
        >
          <p>
            <span className={cx('sd-pill', hits ? 'sd-pill--yes' : 'sd-pill--no')}>
              {hits ? c.try.matches : c.try.noMatch}
            </span>
            {!hits && why ? <small>{why}</small> : null}
          </p>
          <p className="sd-try__res">
            {decision.kind === 'unresolved'
              ? renderRich(
                  c.try.resultHeld,
                  { held: (chunk) => <b className="sd-held-txt">{chunk}</b> },
                  {
                    why: (decision.reason === 'conflicting-rules-equal-priority'
                      ? pc.common.heldTwoRules
                      : pc.common.heldNoSetting
                    ).toLowerCase(),
                  }
                )
              : renderRich(
                  c.try.resultRoute,
                  { b: (chunk) => <b>{chunk}</b> },
                  {
                    kind:
                      decision.documentKind === 'invoice'
                        ? pc.common.kindAccusative.invoice
                        : pc.common.kindAccusative.receipt,
                    name: connections.providerOf(decision.connectionId).connection.name,
                    when: ((): string => {
                      const mode = connections.providerOf(decision.connectionId).modeFor(decision.documentKind);
                      return mode === 'manual' ? c.try.whenManual : mode === 'batch' ? c.try.whenBatch : '';
                    })(),
                  }
                )}
          </p>
        </div>
      ) : (
        <p className="sd-help">
          <span className="sd-spin" />
        </p>
      )}
    </section>
  );
}
