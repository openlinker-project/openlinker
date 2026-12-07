/**
 * SalesDocumentsGiftsScreen (#4437)
 *
 * "Gratisy": how a gift (always 0.00 on the order) appears on invoices and receipts, OpenLinker-wide.
 * Five forms, a live mini document, the providers that refuse a 0.00 line, the order in which a
 * promotion, a channel and this default win, and how bundles land on a document. Saves the default
 * through the gift-documents settings; a read-only role sees the same page with the choice locked.
 *
 * The mini document runs the mirrored core presenter, so it says what a document would say,
 * including the fallback a receipt takes for "shown as 0.00".
 *
 * @module features/sales-documents/components
 */
import { useState, type ReactElement } from 'react';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import { ErrorState, LoadingState } from '../../../shared/ui/feedback-state';
import {
  isGiftUnitPriceAmount,
  presentGiftLines,
  useDocumentProvidersQuery,
  useGiftDocumentSettingsQuery,
  useSaveGiftDocumentDefault,
  type GiftDocumentFormChoice,
  type GiftPresentationLine,
} from '../../gift-documents';
import { useDemoMode } from '../../system';
import { CheckGlyph, WarningGlyph } from './sales-document-glyphs';
import { SalesDocumentTag } from './sales-document-tag';
import { SalesDocumentsFrame, useSalesDocumentsToast } from './sales-documents-frame';
import { Seg } from './seg';

/** The mockup's order: the BaseLinker-compatible default first, the risky omission last. */
export const GIFT_FORM_ORDER: readonly GiftDocumentFormChoice[] = [
  'technical-cent',
  'priced-in',
  'show-zero',
  'custom-price',
  'omit',
];

const FORM_KEY = {
  'technical-cent': 'technicalCent',
  'priced-in': 'pricedIn',
  'show-zero': 'showZero',
  'custom-price': 'customPrice',
  omit: 'omit',
} as const satisfies Record<GiftDocumentFormChoice, string>;

const FORM_DESC_KEY = {
  'technical-cent': 'technicalCentDesc',
  'priced-in': 'pricedInDesc',
  'show-zero': 'showZeroDesc',
  'custom-price': 'customPriceDesc',
  omit: 'omitDesc',
} as const satisfies Record<GiftDocumentFormChoice, string>;

/** The sample order: 203.98 paid for coffee and tea at 5 %, a mug worth 19.99 at 23 % as the gift. */
const SAMPLE_PAID = 203.98;
const SAMPLE_INVOICE_NUMBER = 'FV 438/12/2026';
const DEFAULT_CUSTOM_PRICE = 5;
const MAX_CUSTOM_PRICE = 189.99;

interface SampleLine extends GiftPresentationLine {
  key: 'coffee' | 'tea' | 'gift';
}

function parseAmount(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  return Number.isFinite(value) && value > 0 && value <= MAX_CUSTOM_PRICE ? value : null;
}

export function giftPreviewLines(
  form: GiftDocumentFormChoice,
  customPrice: number | null,
  acceptsZeroValueLine: boolean
): SampleLine[] {
  const sample: SampleLine[] = [
    { key: 'coffee', quantity: 1, unitPriceGross: 189.99, taxRate: '5' },
    { key: 'tea', quantity: 1, unitPriceGross: 13.99, taxRate: '5' },
    {
      key: 'gift',
      quantity: 1,
      unitPriceGross: 0,
      taxRate: '23',
      isGift: true,
      referenceUnitPriceGross: 19.99,
      ...(form === 'custom-price' && customPrice !== null
        ? { giftUnitPriceGross: customPrice }
        : {}),
    },
  ];
  return presentGiftLines(sample, form, acceptsZeroValueLine, { currency: 'PLN' }).lines;
}

type Precedence = 'default' | 'channel' | 'promotion';

export function SalesDocumentsGiftsScreen(): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const gc = copy.gifts;
  const plural = usePlural();
  const format = useFormat();
  const { say, toast } = useSalesDocumentsToast();
  const canWrite = useWriteAccess('connections:write', useDemoMode()).canWrite;
  const settingsQ = useGiftDocumentSettingsQuery();
  const providersQ = useDocumentProvidersQuery();
  const save = useSaveGiftDocumentDefault();
  const [draftForm, setDraftForm] = useState<GiftDocumentFormChoice | null>(null);
  const [draftAmount, setDraftAmount] = useState<string | null>(null);
  const [doc, setDoc] = useState<'receipt' | 'invoice'>('receipt');
  const [scn, setScn] = useState<Precedence>('default');

  const two = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  const savedForm = settingsQ.data?.giftDocumentForm ?? 'technical-cent';
  const savedAmount = settingsQ.data?.giftDocumentUnitPrice ?? null;
  const form = draftForm ?? savedForm;
  const amountText =
    draftAmount ??
    format.number(savedAmount === null ? DEFAULT_CUSTOM_PRICE : Number(savedAmount), two);
  const amount = parseAmount(amountText);
  const amountInvalid = form === 'custom-price' && amount === null;
  const amountChanged =
    form === 'custom-price' &&
    amount !== null &&
    (savedAmount === null || Number(savedAmount) !== amount);
  const dirty = form !== savedForm || amountChanged;

  const providers = providersQ.data?.providers;
  const invoiceProviders = (providers ?? []).filter((p) => p.kind === 'invoice');
  const takers = invoiceProviders.filter((p) => p.acceptsZeroValueLine === true).map((p) => p.name);
  const refusers = invoiceProviders
    .filter((p) => p.acceptsZeroValueLine === false)
    .map((p) => p.name);
  // A receipt never takes a 0.00 line; unknown providers leave the invoice preview at face value.
  const acceptsZero =
    doc === 'invoice' &&
    (providers === undefined ||
      providers.some((p) => p.kind === 'invoice' && p.acceptsZeroValueLine === true));
  const lines = giftPreviewLines(form, amount, acceptsZero);
  const total = lines.reduce((sum, l) => sum + l.unitPriceGross * l.quantity, 0);
  const sumOk = Math.round(total * 100) === Math.round(SAMPLE_PAID * 100);
  const hasGift = lines.some((l) => l.key === 'gift');

  const discard = (): void => {
    setDraftForm(null);
    setDraftAmount(null);
  };
  const onSave = async (): Promise<void> => {
    if (amountInvalid || !dirty) return;
    const unitPrice = form === 'custom-price' && amount !== null ? amount.toFixed(2) : undefined;
    if (unitPrice !== undefined && !isGiftUnitPriceAmount(unitPrice)) return;
    try {
      await save.mutateAsync({ form, unitPrice });
      discard();
      say(gc.saved);
    } catch (error) {
      say(describeApiError(error, 'gift-documents'), true);
    }
  };

  const steps: [Precedence, string, string][] = [
    ['promotion', gc.step.promotion, gc.step.promotionDesc],
    ['channel', gc.step.channel, gc.step.channelDesc],
    ['default', gc.step.default, gc.step.defaultDesc],
  ];
  const skipped = (v: Precedence): boolean =>
    (scn === 'promotion' && v !== 'promotion') || (scn === 'channel' && v === 'default');

  return (
    <SalesDocumentsFrame title={copy.common.pageTitle} lead={gc.lead} subNav="gifts" toast={toast}>
      {settingsQ.isLoading ? (
        <LoadingState
          title={copy.market.state.loadingTitle}
          message={copy.market.state.loadingBody}
        />
      ) : settingsQ.isError ? (
        <ErrorState
          title={copy.market.state.errorTitle}
          message={describeApiError(settingsQ.error, 'gift-documents')}
        />
      ) : (
        <div className="sd-grid sd-grid--gifts">
          <div className="sd-main">
            <section className="sd-card">
              <header className="sd-card__head">
                <div>
                  <h2>{gc.cardTitle}</h2>
                  <p>{gc.cardSub}</p>
                </div>
              </header>
              <fieldset className="sd-forms" disabled={!canWrite}>
                <legend className="sd-sr">{gc.legend}</legend>
                {GIFT_FORM_ORDER.map((v) => (
                  <label
                    key={v}
                    className={['sd-form', form === v ? 'is-on' : ''].filter(Boolean).join(' ')}
                  >
                    <input
                      type="radio"
                      name="gift-form"
                      checked={form === v}
                      onChange={() => setDraftForm(v)}
                    />
                    <span className="sd-form__txt">
                      <b>
                        {gc.form[FORM_KEY[v]]}
                        {v === 'technical-cent' ? (
                          <SalesDocumentTag tone="quiet">{gc.likeBaselinker}</SalesDocumentTag>
                        ) : null}
                      </b>
                      <small>{gc.form[FORM_DESC_KEY[v]]}</small>
                    </span>
                    {v === 'custom-price' && form === v ? (
                      <span className="sd-input sd-form__in">
                        <input
                          inputMode="decimal"
                          value={amountText}
                          onChange={(event) => setDraftAmount(event.target.value)}
                          aria-label={gc.customPriceAria}
                          aria-invalid={amountInvalid || undefined}
                        />
                        <span>{copy.common.currencySign.PLN}</span>
                      </span>
                    ) : null}
                  </label>
                ))}
              </fieldset>
              {form === 'show-zero' && refusers.length > 0 ? (
                <div className="sd-callout" role="note">
                  <WarningGlyph size={18} />
                  <div>
                    <b>{gc.zeroTitle}</b>
                    <p>
                      {takers.length
                        ? `${plural(takers.length, gc.zeroTakers, { names: format.list(takers) })} `
                        : ''}
                      {plural(refusers.length, gc.zeroRefusers, { names: format.list(refusers) })}
                    </p>
                  </div>
                </div>
              ) : null}
              <p className="sd-foot-note">{gc.footNote}</p>
            </section>

            <section className="sd-card">
              <header className="sd-card__head">
                <div>
                  <h2>{gc.precedenceTitle}</h2>
                  <p>{gc.precedenceSub}</p>
                </div>
              </header>
              <div className="sd-prec__try">
                <span>{gc.try}</span>
                <Seg
                  label={gc.trySeg}
                  value={scn}
                  onChange={setScn}
                  options={[
                    ['default', gc.tryNothing],
                    ['channel', gc.tryChannel],
                    ['promotion', gc.tryPromotion],
                  ]}
                />
              </div>
              <ol className="sd-prec">
                {steps.map(([v, title, desc]) => (
                  <li
                    key={v}
                    className={[
                      'sd-prec__step',
                      scn === v ? 'is-win' : '',
                      skipped(v) ? 'is-skip' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <b>{title}</b>
                    <small>{desc}</small>
                    {scn === v ? <SalesDocumentTag tone="ok">{gc.wins}</SalesDocumentTag> : null}
                  </li>
                ))}
              </ol>
            </section>

            <section className="sd-card">
              <header className="sd-card__head">
                <div>
                  <h2>{gc.bundlesTitle}</h2>
                  <p>{gc.bundlesBody}</p>
                </div>
              </header>
            </section>
          </div>

          <aside className="sd-aside">
            <section className="sd-card sd-minidoc" aria-label={gc.previewAria}>
              <div className="sd-minidoc__head">
                <h2 className="sd-aside__t">{gc.preview}</h2>
                <Seg
                  label={gc.previewSeg}
                  value={doc}
                  onChange={setDoc}
                  options={[
                    ['receipt', copy.common.kind.receipt],
                    ['invoice', copy.common.kind.invoice],
                  ]}
                />
              </div>
              <div
                className={['sd-paper', doc === 'invoice' ? 'is-invoice' : '']
                  .filter(Boolean)
                  .join(' ')}
              >
                <p className="sd-paper__t">
                  {doc === 'invoice'
                    ? interpolate(gc.paperInvoice, { number: SAMPLE_INVOICE_NUMBER })
                    : gc.paperReceipt}
                </p>
                <ul>
                  {lines.map((l, i) => (
                    <li key={`${l.key}-${i}`} className={l.key === 'gift' ? 'is-gift' : undefined}>
                      <span>{gc.sample[l.key]}</span>
                      <small>{`${l.taxRate}%`}</small>
                      <b className="sd-num">{format.number(l.unitPriceGross, two)}</b>
                    </li>
                  ))}
                  {hasGift ? null : (
                    <li className="is-gift is-none">
                      <span>{gc.sample.gift}</span>
                      <em>{gc.noLine}</em>
                    </li>
                  )}
                </ul>
                <p className="sd-paper__sum">
                  <span>{gc.paperTotal}</span>
                  <b className="sd-num">{format.money(total, 'PLN')}</b>
                </p>
              </div>
              {sumOk ? (
                <p className="sd-minidoc__ok">
                  <CheckGlyph size={14} />
                  {gc.sumOk}
                </p>
              ) : null}
            </section>
          </aside>
        </div>
      )}
      {dirty && canWrite ? (
        <div className="sd-savebar" role="region" aria-label={gc.unsavedAria}>
          <span>{gc.unsaved}</span>
          <Button tone="ghost" className="sd-btn-sm" onClick={discard}>
            {gc.undo}
          </Button>
          <Button
            tone="primary"
            className="sd-btn-sm"
            disabled={amountInvalid || save.isPending}
            onClick={() => void onSave()}
          >
            {copy.common.save}
          </Button>
        </div>
      ) : null}
    </SalesDocumentsFrame>
  );
}
