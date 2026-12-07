/**
 * SalesDocumentRuleComposer (#4437)
 *
 * The rule composer: a wide drawer (a sheet from the bottom on a phone). The rule reads back as one
 * sentence, and the collision answer sits at the top, live from the first change, so nobody fills
 * the whole form to learn at the bottom that the rule cannot be switched on: a colliding rule saves
 * as a draft instead. The collision answer is the server's overlap check; "how many waiting orders
 * this covers" is the server's preview, and covering more than 50 asks first.
 *
 * Rendered into a portal, so it carries `sd-root` itself for the stylesheet.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { holdInert } from '../../../shared/lib/hold-inert';
import {
  interpolate,
  renderRich,
  selectPluralForm,
  useActiveLocale,
  useFormat,
  useMessages,
  usePlural,
} from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import { TrashIcon } from '../../../shared/ui/icons';
import { ConfirmDialog } from '../../../shared/ui/confirm-dialog';
import { HelpHint } from '../../../shared/ui/help-hint';
import type {
  SalesDocumentChannelRule,
  SalesDocumentDecision,
  SalesDocumentRuleStatus,
} from '../api/sales-document-channel.types';
import type { SalesDocumentConditionInput } from '../api/sales-document-rules.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';
import { useCreateSalesDocumentRuleMutation } from '../hooks/use-create-sales-document-rule-mutation';
import { useSalesDocumentRuleOverlapQuery } from '../hooks/use-sales-document-rule-overlap-query';
import { useSalesDocumentRulePreviewQuery } from '../hooks/use-sales-document-rule-preview-query';
import { neverSendsTaxId, useSalesDocumentTaxCoverage } from '../hooks/use-sales-document-tax-coverage';
import { useUpdateSalesDocumentRuleMutation } from '../hooks/use-update-sales-document-rule-mutation';
import {
  RULE_FIELD_VALUES,
  RULE_PAYMENT_METHOD_VALUES,
  conditionsFromDraft,
  draftFromRule,
  draftIssue,
  emptyDraft,
  sameConditions,
  toConditionViews,
  type RuleDraft,
  type RuleField,
} from '../lib/rule-conditions';
import { useCountryPhrase } from '../lib/use-country-phrase';
import type { RuleCopy } from '../lib/use-rule-copy';
import type { SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { Reveal } from './reveal';
import { SalesDocumentChannelPicker } from './sales-document-channel-picker';
import { SalesDocumentProviderPicker } from './sales-document-provider-picker';
import { SalesDocumentRuleTry } from './sales-document-rule-try';
import { SalesDocumentTag } from './sales-document-tag';
import {
  CheckGlyph,
  ChevronGlyph,
  CloseGlyph,
  InfoGlyph,
  InvoiceGlyph,
  PlusGlyph,
  ReceiptGlyph,
  WarningGlyph,
} from './sales-document-glyphs';
import { Seg } from './seg';

/** Covering more waiting orders than this on save asks first. */
export const BACKFILL_CONFIRM_ABOVE = 50;
const CLOSE_MS = 180;
const LEAVE_MS = 160;

const WIRE_FIELD: Record<RuleField, SalesDocumentConditionInput['field']> = {
  channel: 'sourceConnection',
  tax: 'buyerHasTaxId',
  wants: 'buyerWantsInvoice',
  total: 'orderTotalGross',
  currency: 'orderCurrency',
  pay: 'paymentMethod',
};

type Status = 'checking' | 'error' | 'invalid' | 'dup' | 'conflict' | 'undecided' | 'ok';

export interface SalesDocumentRuleComposerProps {
  country: string;
  /** The rule being edited; absent for a new one. */
  editing: SalesDocumentChannelRule | null;
  /** The rule a held order collided with, highlighted in the overlap list ("Popraw regułę"). */
  highlight?: SalesDocumentChannelRule | null;
  /** What the country's last row gives the orders no rule takes; repeated at the end of the sentence. */
  rest: SalesDocumentDecision;
  /** The channel a new rule starts with (the channel page's connection). */
  channel: string | null;
  rules: readonly SalesDocumentChannelRule[];
  today: string;
  connections: SalesDocumentConnections;
  text: RuleCopy;
  onClose: () => void;
  onSaved: (message: string) => void;
  onFailed: (message: string) => void;
}

export function SalesDocumentRuleComposer({
  country,
  editing,
  highlight = null,
  rest: restDecision,
  channel,
  rules,
  today,
  connections,
  text,
  onClose,
  onSaved,
  onFailed,
}: SalesDocumentRuleComposerProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const c = copy.composer;
  const plural = usePlural();
  const locale = useActiveLocale();
  const fmt = useFormat();
  const phrase = useCountryPhrase(country);
  const [d, setD] = useState<RuleDraft>(() =>
    editing ? draftFromRule(editing, today) : emptyDraft(today, channel)
  );
  const set = (patch: Partial<RuleDraft>): void => setD((x) => ({ ...x, ...patch }));
  const [details, setDetails] = useState(!!highlight);
  const [born, setBorn] = useState<RuleField | null>(null);
  const [leaving, setLeaving] = useState<RuleField | null>(null);
  const [adding, setAdding] = useState(false);
  const [backfillOpen, setBackfillOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [closing, setClosing] = useState(false);
  const box = useRef<HTMLElement>(null);
  const queryClient = useQueryClient();
  const create = useCreateSalesDocumentRuleMutation();
  const update = useUpdateSalesDocumentRuleMutation();
  const saving = create.isPending || update.isPending;

  const close = (): void => {
    setClosing(true);
    window.setTimeout(onClose, CLOSE_MS);
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  // The backfill confirm owns Escape while it is open.
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;

  /* modal: the page behind goes inert, Tab stays inside, focus returns where it came from */
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const release = holdInert(document.getElementById('root'));
    box.current?.querySelector<HTMLElement>('#sd-comp-t')?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (
        event.key === 'Escape' &&
        !document.body.classList.contains('pm-guide-open') &&
        !confirmRef.current
      ) {
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !box.current) return;
      const focusables = [
        ...box.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),select,[href]'
        ),
      ].filter((el) => !el.closest('[inert]'));
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      release();
      prev?.focus();
    };
  }, []);

  const provider = d.prov ? connections.providerOf(d.prov) : null;
  const issue = draftIssue(d, provider?.kinds ?? null);
  const drafted = conditionsFromDraft(d);
  // A rule needs one condition on the wire; with none it covers every order of the country.
  const conditions: SalesDocumentConditionInput[] = drafted.length
    ? drafted
    : [{ field: 'orderCountry', op: 'eq', stringValue: country }];
  const effectiveFrom = d.from || today;
  const overlapInput = {
    country,
    conditions,
    effectiveFrom,
    ...(editing ? { excludeRuleId: editing.id } : {}),
  };
  const ready = issue === null && /^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom);
  const overlap = useSalesDocumentRuleOverlapQuery(overlapInput, ready);
  const preview = useSalesDocumentRulePreviewQuery(
    { ...overlapInput, documentKind: d.kind, connectionId: d.prov },
    ready && effectiveFrom <= today
  );
  const others = rules.filter((x) => x.status === 'active' && x.id !== editing?.id);
  const duplicate = others.find((x) => sameConditions(x.conditions, conditions));
  const conflicts = (overlap.verdict?.overlapping ?? [])
    .map((hit) => rules.find((x) => x.id === hit.ruleId))
    .filter((x): x is SalesDocumentChannelRule => !!x);
  // The server could not decide for these: never folded into "no conflict" (#3190).
  const undecided = (overlap.verdict?.undecided ?? [])
    .map((hit) => rules.find((x) => x.id === hit.ruleId))
    .filter((x): x is SalesDocumentChannelRule => !!x);
  const status: Status =
    issue !== null
      ? 'invalid'
      : overlap.state === 'pending' ||
          overlap.state === 'incomplete' ||
          (overlap.state === 'settling' && !overlap.verdict)
        ? 'checking'
        : overlap.state === 'unavailable'
          ? 'error'
          : duplicate
            ? 'dup'
            : conflicts.length
              ? 'conflict'
              : undecided.length
                ? 'undecided'
                : 'ok';
  const pending = overlap.state === 'settling' && !!overlap.verdict;

  const statusLine: Record<Status, ReactNode> = {
    checking: (
      <>
        <span className="sd-spin" />
        {plural(others.length, c.status.checking)}
      </>
    ),
    invalid: (
      <>
        <InfoGlyph size={16} />
        {issue ? c.status[issue] : null}
      </>
    ),
    error: (
      <>
        <WarningGlyph size={16} />
        {c.status.error}
      </>
    ),
    dup: (
      <>
        <WarningGlyph size={16} />
        {c.status.duplicate}
      </>
    ),
    conflict: (
      <>
        <WarningGlyph size={16} />
        {plural(conflicts.length, c.status.conflict)}
      </>
    ),
    undecided: (
      <>
        <WarningGlyph size={16} />
        {plural(undecided.length, c.status.undecided)}
      </>
    ),
    ok: (
      <>
        <CheckGlyph size={16} />
        {others.length ? c.status.ok : interpolate(c.status.okFirst, { in: phrase.in })}
      </>
    ),
  };

  const views = toConditionViews(drafted);
  const chC = views.find((x) => x.f === 'channel');
  // The trap behind "numer podatkowy": channels that say nothing, so neither answer matches.
  const pickerIds = connections.channels.map((x) => x.id);
  const coverage = useSalesDocumentTaxCoverage(country, pickerIds, d.order.includes('tax'));
  const silent = new Set(pickerIds.filter((id) => neverSendsTaxId(coverage.channels.get(id))));
  const chosen = chC && chC.f === 'channel' && !chC.not ? chC.v : null;
  const chosenCounts = chosen?.map((id) => coverage.channels.get(id));
  const pool =
    chosen && chosenCounts?.every(Boolean)
      ? chosenCounts.reduce<{ total: number; unknown: number }>(
          (n, x) => ({ total: n.total + (x?.total ?? 0), unknown: n.unknown + (x?.unknown ?? 0) }),
          { total: 0, unknown: 0 }
        )
      : chosen
        ? undefined
        : coverage.country;
  const silentChosen = (chosen ?? pickerIds).filter((id) => silent.has(id));
  const restKind = restDecision.kind === 'unresolved' ? null : restDecision;
  const rest = views.filter((x) => x.f !== 'channel');
  const chMissing = d.order.includes('channel') && d.ch.length === 0;
  const tok = (chunk: string): ReactNode => <span className="sd-tok">{chunk}</span>;
  const [whenHead, whenTail] = c.sentence.when.split('{conditions}');
  const kindAcc =
    d.kind === 'invoice' ? copy.common.kindAccusative.invoice : copy.common.kindAccusative.receipt;
  const curSign = (copy.common.currencySign as Readonly<Record<string, string>>)[d.cur] ?? d.cur;
  const free = RULE_FIELD_VALUES.filter((f) => !d.order.includes(f));
  const fieldLabel = (f: RuleField): string =>
    copy.common.field[WIRE_FIELD[f] as keyof typeof copy.common.field];
  const remove = (f: RuleField): void => {
    setLeaving(f);
    window.setTimeout(() => {
      setLeaving(null);
      setD((x) => ({ ...x, order: x.order.filter((y) => y !== f) }));
    }, LEAVE_MS);
  };
  const add = (f: RuleField): void => {
    set({ order: [...d.order, f] });
    setBorn(f);
    setAdding(false);
  };

  const count = preview.data?.count ?? 0;
  const capped = preview.data?.capped ?? false;
  const countText = capped ? `${count}+` : String(count);
  const backfillCovers = ready && effectiveFrom <= today && count > BACKFILL_CONFIRM_ABOVE;

  const save = async (next: SalesDocumentRuleStatus): Promise<void> => {
    setConfirm(false);
    const body = {
      conditions,
      documentKind: d.kind,
      connectionId: d.prov,
      effectiveFrom,
      status: next,
    };
    try {
      if (editing) await update.mutateAsync({ id: editing.id, input: body });
      else await create.mutateAsync({ country, ...body });
      onSaved(
        next === 'draft'
          ? c.savedDraft
          : effectiveFrom > today
            ? interpolate(c.enabledFrom, { date: fmt.date(effectiveFrom) })
            : c.enabled
      );
      close();
    } catch (error) {
      onFailed(describeApiError(error, 'sales-documents'));
    }
  };
  const saveEnabled = (): void => {
    if (backfillCovers) setConfirm(true);
    else void save('active');
  };

  return createPortal(
    <div className="sd-root">
      <div
        className={['sd-scrim', closing ? 'is-closing' : ''].filter(Boolean).join(' ')}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) close();
        }}
      >
        <aside
          ref={box}
          className="sd-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sd-comp-t"
        >
          <header className="sd-drawer__head">
            <div>
              <h2 id="sd-comp-t" tabIndex={-1}>
                {editing
                  ? editing.status === 'draft'
                    ? c.titleDraft
                    : copy.market.ruleRow.edit.labelActive
                  : c.titleNew}
              </h2>
              <p>{country === '*' ? copy.restOfWorld : interpolate(c.subtitle, { from: phrase.from })}</p>
            </div>
            <button type="button" className="sd-link sd-linkbtn sd-drawer__cancel" onClick={close}>
              {copy.common.cancel}
            </button>
            <button
              type="button"
              className="sd-icon-btn"
              onClick={close}
              aria-label={copy.common.close}
            >
              <CloseGlyph size={18} />
            </button>
          </header>

          <div className="sd-summary">
            <p className="sd-sentence">
              {chC && chC.f === 'channel'
                ? renderRich(
                    c.sentence.fromChannel,
                    { tok },
                    {
                      channels: chC.not
                        ? interpolate(c.sentence.otherThan, {
                            names: text.list(
                              chC.v.map((id) => connections.channelOf(id).connection.name),
                              'and'
                            ),
                          })
                        : text.condText(chC),
                      from: phrase.from,
                    }
                  )
                : chMissing
                  ? renderRich(
                      c.sentence.fromChannelEmpty,
                      { empty: (chunk) => <span className="sd-tok sd-tok--empty">{chunk}</span> },
                      { from: phrase.from }
                    )
                  : interpolate(rest.length ? c.sentence.order : c.sentence.everyOrder, {
                      from: phrase.from,
                    })}
              {rest.length > 0 ? (
                <>
                  {whenHead}
                  {rest.map((x, i) => (
                    <span key={x.f}>
                      {i ? c.sentence.and : ''}
                      <span className="sd-tok">{text.condText(x)}</span>
                    </span>
                  ))}
                  {whenTail}
                </>
              ) : null}
              {renderRich(c.sentence.gets, { tok }, { kind: kindAcc })}
              {provider
                ? renderRich(
                    d.kind === 'invoice' ? c.sentence.issuedByInvoice : c.sentence.issuedByReceipt,
                    { tok },
                    { connection: provider.connection.name }
                  )
                : null}
              .
            </p>
            <p className="sd-sentence__rest">
              {interpolate(c.restLead, { from: phrase.from })}{' '}
              {restKind ? (
                <b>
                  {(restKind.documentKind === 'invoice' ? copy.common.kind.invoice : copy.common.kind.receipt).toLowerCase()}
                  , {connections.providerOf(restKind.connectionId).connection.name}
                </b>
              ) : (
                <b className="sd-held-txt">{c.restHeld}</b>
              )}
              . <span>{c.restUnchanged}</span>
            </p>
            <div
              className={[
                'sd-status',
                // Undecided has no look of its own: it reads as a problem, never as "ok".
                `sd-status--${status === 'undecided' ? 'error' : status}`,
                pending ? 'is-pending' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <p id="sd-comp-status">{statusLine[status]}</p>
              {status === 'conflict' || status === 'dup' || status === 'undecided' ? (
                <button
                  type="button"
                  className="sd-disclose"
                  aria-expanded={details}
                  onClick={() => setDetails((v) => !v)}
                >
                  <ChevronGlyph size={14} />
                  {details ? copy.common.hide : copy.common.show}
                </button>
              ) : null}
              {status === 'error' ? (
                <button
                  type="button"
                  className="sd-disclose"
                  onClick={() =>
                    void queryClient.refetchQueries({
                      queryKey: [...salesDocumentRulesQueryKeys.all, 'overlap-check'],
                    })
                  }
                >
                  {c.status.retry}
                </button>
              ) : null}
            </div>
            <span className="sr-only" role="status">
              {pending || status === 'checking' ? '' : statusLine[status]}
            </span>
            <Reveal
              open={
                details && (status === 'conflict' || status === 'dup' || status === 'undecided')
              }
            >
              <ul className="sd-clash">
                {status === 'dup' && duplicate ? <li>{text.ruleText(duplicate)}</li> : null}
                {status === 'conflict'
                  ? conflicts.map((x) => (
                      <li key={x.id} className={highlight?.id === x.id ? 'is-hl' : undefined}>
                        {highlight?.id === x.id ? (
                          <SalesDocumentTag tone="err">{c.highlightTag}</SalesDocumentTag>
                        ) : null}
                        {text.ruleText(x)}
                      </li>
                    ))
                  : null}
                {status === 'undecided'
                  ? undecided.map((x) => <li key={x.id}>{text.ruleText(x)}</li>)
                  : null}
              </ul>
            </Reveal>
          </div>

          <div className="sd-drawer__body">
            <section className="sd-step">
              <h3>{c.step.conditions}</h3>
              <ul className="sd-conds">
                {d.order.map((f) => (
                  <li
                    key={f}
                    className={[
                      'sd-crow',
                      born === f ? 'is-new' : '',
                      leaving === f ? 'is-leaving' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <div className="sd-crow__head">
                      <b>{fieldLabel(f)}</b>
                      <button
                        type="button"
                        className="sd-crow__del"
                        onClick={() => remove(f)}
                        aria-label={interpolate(c.removeCondition, { field: fieldLabel(f) })}
                      >
                        <TrashIcon size={16} />
                        <span aria-hidden="true">{copy.common.delete}</span>
                      </button>
                    </div>
                    {f === 'channel' ? (
                      <SalesDocumentChannelPicker
                        channels={connections.channels}
                        value={d.ch}
                        onChange={(v) => set({ ch: v })}
                        not={d.chNot}
                        onNot={(v) => set({ chNot: v })}
                        text={text}
                        silent={silent}
                      />
                    ) : null}
                    {f === 'tax' ? (
                      <>
                        <Seg
                          label={fieldLabel('tax')}
                          value={d.tax ? 'y' : 'n'}
                          onChange={(v) => set({ tax: v === 'y' })}
                          options={[
                            ['y', c.taxIdGiven],
                            ['n', c.taxIdNotGiven],
                          ]}
                        />
                        {pool ? (
                          <div className="sd-unknown" role="note">
                            <InfoGlyph size={16} />
                            <p>
                              <b>
                                {interpolate(selectPluralForm(pool.total, c.unknownTax.count, locale), {
                                  unknown: pool.unknown,
                                  total: pool.total,
                                  scope: chosen ? c.unknownTax.fromChosen : phrase.from,
                                })}
                              </b>{' '}
                              {c.unknownTax.body}
                              {silentChosen.length
                                ? ` ${interpolate(
                                    silentChosen.length > 1 ? c.unknownTax.silentMany : c.unknownTax.silentOne,
                                    {
                                      names: text.list(
                                        silentChosen.map((id) => connections.channelOf(id).connection.name),
                                        'comma'
                                      ),
                                    }
                                  )}`
                                : ''}
                              <HelpHint guide="g-unknown" label={c.unknownTax.helpLabel} />
                            </p>
                          </div>
                        ) : null}
                      </>
                    ) : null}
                    {f === 'wants' ? (
                      <Seg
                        label={fieldLabel('wants')}
                        value={d.wants ? 'y' : 'n'}
                        onChange={(v) => set({ wants: v === 'y' })}
                        options={[
                          ['y', c.wantsInvoice],
                          ['n', c.notWantsInvoice],
                        ]}
                      />
                    ) : null}
                    {f === 'currency' ? (
                      <Seg
                        label={fieldLabel('currency')}
                        value={d.cur}
                        onChange={(v) => set({ cur: v })}
                        options={[
                          ['PLN', 'PLN'],
                          ['EUR', 'EUR'],
                        ]}
                      />
                    ) : null}
                    {f === 'pay' ? (
                      <div className="sd-checks">
                        {RULE_PAYMENT_METHOD_VALUES.map((p) => (
                          <label
                            key={p}
                            className={['sd-check-pill', d.pay.includes(p) ? 'is-on' : '']
                              .filter(Boolean)
                              .join(' ')}
                          >
                            <input
                              type="checkbox"
                              checked={d.pay.includes(p)}
                              onChange={() =>
                                set({
                                  pay: d.pay.includes(p)
                                    ? d.pay.filter((x) => x !== p)
                                    : [...d.pay, p],
                                })
                              }
                            />
                            {copy.common.payment[p]}
                          </label>
                        ))}
                      </div>
                    ) : null}
                    {f === 'total' ? (
                      <div className="sd-amount">
                        <label>
                          <span>{copy.check.filter.amountFrom}</span>
                          <input
                            inputMode="decimal"
                            value={d.lo}
                            placeholder="0"
                            onChange={(event) => set({ lo: event.target.value })}
                            aria-invalid={issue === 'amountOrder' || undefined}
                            aria-describedby={
                              issue === 'amountOrder' ? 'sd-comp-status' : undefined
                            }
                            aria-label={copy.check.filter.amountFromAria}
                          />
                          <em>{curSign}</em>
                        </label>
                        <label>
                          <span>{copy.check.filter.amountBelow}</span>
                          <input
                            inputMode="decimal"
                            value={d.hi}
                            placeholder={c.amountNoLimit}
                            onChange={(event) => set({ hi: event.target.value })}
                            aria-invalid={issue === 'amountOrder' || undefined}
                            aria-describedby={
                              issue === 'amountOrder' ? 'sd-comp-status' : undefined
                            }
                            aria-label={copy.check.filter.amountBelowAria}
                          />
                          <em>{curSign}</em>
                        </label>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
              {d.order.length === 0 ? (
                <p className="sd-help">{interpolate(c.noConditions, { from: phrase.from })}</p>
              ) : null}
              {free.length > 0 ? (
                <div className="sd-add">
                  <Button
                    tone="secondary"
                    className="sd-btn-sm"
                    aria-expanded={adding}
                    onClick={() => setAdding((v) => !v)}
                  >
                    <PlusGlyph size={15} />
                    {c.addCondition}
                  </Button>
                  <Reveal open={adding}>
                    <div className="sd-add__menu">
                      {free.map((f) => (
                        <button
                          key={f}
                          type="button"
                          className="sd-chip-btn"
                          onClick={() => add(f)}
                        >
                          {fieldLabel(f)}
                        </button>
                      ))}
                    </div>
                  </Reveal>
                </div>
              ) : null}
            </section>

            <section className="sd-step">
              <h3>{c.step.document}</h3>
              <Seg
                label={c.step.document}
                value={d.kind}
                onChange={(v) =>
                  set({
                    kind: v,
                    prov: d.prov && connections.providerOf(d.prov).kinds.includes(v) ? d.prov : '',
                  })
                }
                options={[
                  [
                    'invoice',
                    <>
                      <InvoiceGlyph size={16} />
                      {copy.common.kind.invoice}
                    </>,
                  ],
                  [
                    'fiscal-receipt',
                    <>
                      <ReceiptGlyph size={16} />
                      {copy.common.kind.receipt}
                    </>,
                  ],
                ]}
              />
              <div className="sd-provwrap">
                <SalesDocumentProviderPicker
                  kind={d.kind}
                  value={d.prov}
                  onChange={(p) => set({ prov: p })}
                  connections={connections}
                />
              </div>
            </section>

            <section className="sd-step">
              <h3 className="sd-h2-help">
                {c.step.from}
                <HelpHint guide="g-from" label={c.fromHelpLabel} />
              </h3>
              <label className="sd-date">
                <input
                  type="date"
                  value={d.from}
                  onChange={(event) => set({ from: event.target.value })}
                  aria-label={c.step.from}
                />
              </label>
              {issue === null ? (
                <div className="sd-backfill">
                  {effectiveFrom > today ? (
                    <p>{interpolate(c.backfill.startsOn, { date: fmt.date(effectiveFrom) })}</p>
                  ) : preview.data && count > 0 ? (
                    <>
                      <p>
                        {renderRich(
                          selectPluralForm(count, c.backfill.waiting, locale),
                          { b: (chunk) => <b>{chunk}</b> },
                          { n: countText }
                        )}
                        <button
                          type="button"
                          className="sd-disclose"
                          aria-expanded={backfillOpen}
                          onClick={() => setBackfillOpen((v) => !v)}
                        >
                          <ChevronGlyph size={14} />
                          {backfillOpen ? copy.common.hide : c.backfill.showOrders}
                        </button>
                      </p>
                      <Reveal open={backfillOpen}>
                        <ul className="sd-mini">
                          {preview.data.sample.map((id) => (
                            <li key={id}>
                              <b>
                                <Link to={`/orders/${encodeURIComponent(id)}`}>{id}</Link>
                              </b>
                            </li>
                          ))}
                          {count > preview.data.sample.length ? (
                            <li className="sd-mini__more">
                              {interpolate(c.backfill.more, {
                                count: capped
                                  ? `${count - preview.data.sample.length}+`
                                  : count - preview.data.sample.length,
                              })}
                            </li>
                          ) : null}
                        </ul>
                      </Reveal>
                    </>
                  ) : preview.data ? (
                    <p>{c.backfill.none}</p>
                  ) : (
                    <p>
                      <span className="sd-spin" />
                    </p>
                  )}
                </div>
              ) : null}
            </section>
            <SalesDocumentRuleTry
              country={country}
              candidate={
                issue === null && provider
                  ? { conditions, documentKind: d.kind, connectionId: d.prov }
                  : null
              }
              editingId={editing?.id ?? null}
              connections={connections}
              text={text}
            />
          </div>

          <footer className="sd-drawer__foot">
            {status !== 'ok' && status !== 'checking' ? (
              <small id="sd-comp-why" className="sd-drawer__why">
                {status === 'conflict' || status === 'undecided'
                  ? c.why.conflict
                  : status === 'dup'
                    ? c.why.dup
                    : status === 'error'
                      ? c.why.error
                      : c.why.invalid}
              </small>
            ) : null}
            <span className="sd-sp" />
            <Button
              tone="secondary"
              disabled={!provider?.kinds.includes(d.kind) || saving}
              onClick={() => void save('draft')}
            >
              {c.saveDraft}
            </Button>
            <Button
              tone="primary"
              disabled={status !== 'ok' || saving}
              aria-describedby={status !== 'ok' && status !== 'checking' ? 'sd-comp-why' : undefined}
              onClick={saveEnabled}
            >
              {c.saveEnable}
            </Button>
          </footer>
        </aside>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={interpolate(selectPluralForm(count, c.backfill.confirmTitle, locale), {
          count: countText,
        })}
        description={c.backfill.confirmBody}
        confirmLabel={c.backfill.confirm}
        cancelLabel={copy.common.cancel}
        isConfirming={saving}
        onConfirm={() => void save('active')}
      />
    </div>,
    document.body
  );
}
