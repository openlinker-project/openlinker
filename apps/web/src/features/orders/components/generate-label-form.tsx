/**
 * Generate Label Form (#769)
 *
 * Modal dialog opened from `<OrderShipmentPanel>` for the AC-2
 * Generate-label flow (#4450: the form outgrew an inline expansion).
 * Pre-fills recipient + delivery-method-id + paczkomat-id
 * from `ParsedOrderSnapshot` (AC-3 — Allegro buyer-selected pickup point
 * pre-filled); operator types parcel dimensions + weight.
 *
 * **Pre-flight discipline (tech-review BLOCKING fix)** — the form has no
 * editable recipient inputs in v1. If the snapshot is missing fields the BE
 * requires, submit is disabled and an Alert lists what's missing so the
 * operator can fix it at the source (re-poll the order, update the buyer in
 * the source platform, etc.) instead of bouncing off a 400. The paczkomat
 * flow doesn't need a shipping address (the parcel goes to the locker), so
 * we skip the address block entirely for paczkomat regardless of snapshot
 * completeness.
 *
 * Async-pending UX per plan §3.6: whole form is `<fieldset disabled>` during
 * mutation; submit button advertises the ~30s wait; after 5s an inline
 * status note + `aria-live="polite"` announces "Allegro is still processing".
 *
 * @module apps/web/src/features/orders/components
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react';
import { useForm, type SubmitHandler } from 'react-hook-form';
import { pickupPointKindLabel } from '../lib/pickup-point-kind';
import { useQueryClient } from '@tanstack/react-query';

import { useConnectionsQuery } from '../../connections';
import { captureDemoEvent } from '../../demo';
import { interpolate, useMessages, usePlural, type Messages, type ResolvedCopy } from '../../../shared/i18n';
import { usePlatform } from '../../../shared/plugins';
import {
  Alert,
  Button,
  CopyableId,
  FieldError,
  FormErrorSummary,
  FormField,
  Input,
  KeyValueList,
  SegmentedControl,
  Select,
  StatusBadge,
  StructuredErrorList,
  Dialog,
  DialogContent,
  DialogTitle,
  ProviderDetails,
} from '@openlinker/ui';
import type { KeyValueItem } from '@openlinker/ui';
import { useToast } from '../../../shared/ui/toast-provider';

import type { OrderRecord } from '../api/orders.types';
import {
  parseOrderSnapshot,
  type ParsedOrderSnapshot,
} from '../api/order-snapshot.schema';
import { ordersQueryKeys } from '../api/orders.query-keys';
import {
  extractShippingFieldErrors,
  extractShippingTraceId,
  useGenerateLabelMutation,
  useLabelDownload,
  resolveLabelDownloadError,
  type GenerateLabelInput,
  type Shipment,
  LOCKER_TEMPLATE_GABARYT,
  SHIPPING_METHOD_LABEL,
} from '../../shipments';
import {
  COD_CURRENCY_VALUES,
  clampCodCurrency,
  codCurrenciesForPlatform,
} from '../../../shared/shipping/cod-currencies';
import {
  INSURED_CURRENCY_VALUES,
  LOCKER_TEMPLATE_VALUES,
  createGenerateLabelSchema,
  type GenerateLabelFormSubmission,
  type GenerateLabelFormValues,
  type LockerTemplate,
} from './generate-label-form.schema';
import { ParcelLinkWarning, parcelLinkVerdictOf, useParcelLinkQuery } from '../../mappings';
import { useRoutedCarrierPlatform } from '../hooks/use-routed-carrier-platform';
import { useRoutedParcelProfile } from '../hooks/use-routed-parcel-profile';
import {
  buildDispatchItem,
  classifyDeliveryMethod,
  detectMissingFields,
  missingFieldMessage,
  resolveShippingMethod,
} from '../lib/dispatch-input';
import { ApiError } from '../../../shared/api/api-error';
import {
  AdditionalLabelFields,
  type AdditionalLabelChoice,
  type AdditionalLabelCarrierOption,
} from './additional-label-fields';
import { replacementsAwaitingRetry } from '../lib/replacement-retry';
import { describeApiError } from '../../../shared/api/describe-api-error';

type GenerateLabelCopy = ResolvedCopy<Messages['orders']>['generateLabelForm'];

interface GenerateLabelFormProps {
  /** The full order record — supplies recipient pre-fill + routing keys. */
  order: OrderRecord;
  /**
   * Paczkomat/pickup-point id from a prior failed shipment (#1826 deep-link
   * retry) — the only field a failed `Shipment` persists that's worth
   * forwarding on retry. Takes precedence over the snapshot's buyer-selected
   * pickup point when supplied. Parcel dimensions/weight are never persisted
   * on `Shipment`, so they're never pre-filled — the operator retypes them
   * on every attempt, same as a fresh generate-label call.
   */
  initialPaczkomatId?: string;
  /**
   * Opened from "Change the pickup point" after the carrier refused the buyer's point:
   * the point becomes editable (it is the value that has to change), still pre-filled
   * with the buyer's choice so the operator sees what was refused.
   */
  pickupPointEditable?: boolean;
  /**
   * One more label for an order that already has one (#4467): every outbound
   * shipment of the order, as the panel already holds them. Present = the
   * dialog asks why the label is added and which carrier buys it.
   */
  additional?: { readonly shipments: readonly Shipment[] };
  /** Called after a successful submission so the parent can collapse the
   * inline expansion. */
  onSuccess: () => void;
  /** Called when the operator clicks Cancel to abort without submitting. */
  onCancel: () => void;
}

const SLOW_NOTICE_DELAY_MS = 5_000;

/**
 * Window during which a missing Allegro pickup-point is considered "still
 * arriving" rather than "absent" (#839 AC-3). Allegro Delivery resolves the
 * buyer's locker asynchronously — the order arrives before the
 * pickup-point payload — so for Allegro-source orders younger than this
 * window we render a retry hint instead of silently falling through to
 * the kurier flow.
 */
const PICKUP_POINT_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

function isWithinPickupPointRetryWindow(createdAtIso: string): boolean {
  const createdAt = new Date(createdAtIso).getTime();
  if (Number.isNaN(createdAt)) return false;
  return Date.now() - createdAt < PICKUP_POINT_RETRY_WINDOW_MS;
}

export function GenerateLabelForm({
  order,
  initialPaczkomatId,
  pickupPointEditable = false,
  additional,
  onSuccess,
  onCancel,
}: GenerateLabelFormProps): ReactElement {
  const ordersCopy = useMessages('orders');
  const technicalDetails = useMessages('ui').apiError.technicalDetailsWith;
  const copy = ordersCopy.generateLabelForm;
  const schema = useMemo(() => createGenerateLabelSchema(copy.validation), [copy]);
  const snapshot = parseOrderSnapshot(order.orderSnapshot);
  const recipient = buildRecipientPreview(snapshot, copy.recipient);
  const bundleCopy = useMessages('bundles');
  const plural = usePlural();
  const packComponents = (order.bundleLines ?? []).flatMap((bundle) => bundle.components);
  const hasPickupPoint = snapshot.pickupPoint !== undefined;
  // Locker-vs-courier is driven by the actual delivery method (#954), not by
  // `pickupPoint` presence alone (which was circular). A resolved pickup point
  // or a locker-classified method ⇒ paczkomat flow.
  const methodClass = classifyDeliveryMethod(snapshot.shipping);
  const shippingMethod = resolveShippingMethod(snapshot);
  // Point-kind label (#1433) — `pop` ⇒ PaczkoPunkt, `apm` or absent ⇒
  // Paczkomat (mirrors the order-delivery panel mapping; the pickup field only
  // renders for the paczkomat flow, so absent defaults to Paczkomat here).
  const lockerPointLabel = pickupPointKindLabel(snapshot.pickupPoint?.pointType) ?? 'Paczkomat';
  // Clear courier signal: the method is known-courier, or — until the snapshot
  // carries the method (#952) — the order has a full street address but no
  // pickup point. Suppresses the locker retry hint on courier orders that will
  // never have a pickup point, while preserving it for likely-locker orders
  // (no street address yet) per #839/#893.
  const hasFullStreetAddress = Boolean(
    snapshot.shippingAddress?.address1 &&
      snapshot.shippingAddress?.city &&
      snapshot.shippingAddress?.postalCode,
  );
  const isLikelyCourier =
    methodClass === 'courier' || (methodClass === 'unknown' && hasFullStreetAddress);
  const missingFields = useMemo(
    () => detectMissingFields(snapshot, shippingMethod),
    [snapshot, shippingMethod],
  );

  const mutation = useGenerateLabelMutation();

  // #4467 - one more label. Labels that exist at the carrier and still count;
  // a replacement may take over only from one the carrier can still cancel.
  const additionalCopy = copy.additional;
  const liveLabels = useMemo(
    () =>
      (additional?.shipments ?? []).filter(
        (s) =>
          s.providerShipmentId !== null &&
          !s.supersededAt &&
          (s.status === 'generated' || s.status === 'dispatched' || s.status === 'delivered'),
      ),
    [additional],
  );
  // A replacement whose old label was cancelled but whose new one failed can be
  // retried: the server skips the cancel and buys onto the failed attempt.
  const awaitingRetry = useMemo(
    () => replacementsAwaitingRetry(additional?.shipments ?? []),
    [additional],
  );
  const replaceableLabels = useMemo(
    () => [
      ...liveLabels.filter((s) => s.status === 'generated' || s.status === 'dispatched'),
      ...awaitingRetry,
    ],
    [liveLabels, awaitingRetry],
  );
  // Set by "Buy anyway" after the carrier did not cancel the old label; read at
  // submit time, so a ref rather than state.
  const proceedIfNotCancelled = useRef(false);
  const [additionalChoice, setAdditionalChoice] = useState<AdditionalLabelChoice>(() =>
    // With no live label left, the only thing to add is the pending replacement.
    liveLabels.length === 0 && awaitingRetry[0]
      ? {
          reason: 'replacement',
          replacesShipmentId: awaitingRetry[0].id,
          connectionId: awaitingRetry[0].connectionId,
        }
      : {
          reason: 'second-parcel',
          replacesShipmentId: null,
          connectionId: liveLabels[0]?.connectionId ?? '',
        },
  );

  // The carrier refused the buyer's point inside this form (#4517): the point is

  // what has to change, so it stays editable for the rest of the dialog's life.

  const [pointRefused, setPointRefused] = useState(false);

  useEffect(() => {

    if (rejectionProviderCode(mutation.error) === 'target_point') setPointRefused(true);

  }, [mutation.error]);
  const labelDownload = useLabelDownload();
  const { showToast } = useToast();

  // AC-3 retry hint (#839) — when the order is Allegro-sourced + the
  // buyer's pickup-point hasn't been resolved yet + the order is young
  // enough that it could still arrive on a later poll, surface a
  // non-blocking Alert offering refetch. Doesn't gate submission — the
  // operator can proceed with the kurier fallback if they're confident
  // the pickup-point will never resolve.
  const connectionsQuery = useConnectionsQuery();
  const queryClient = useQueryClient();
  // #4467: the carrier picker offers connections that can issue labels. A
  // parcel bound for a pickup point stays in the network of the label it sits
  // next to (or replaces): a point code belongs to one carrier's network.
  const additionalBase =
    additionalChoice.reason === 'replacement'
      ? (replaceableLabels.find((s) => s.id === additionalChoice.replacesShipmentId) ??
        liveLabels[0])
      : liveLabels[0];
  // A point code from the order or from the label being added to: either way
  // it belongs to one network.
  const additionalPickupRestricted =
    additional !== undefined && (hasPickupPoint || Boolean(additionalBase?.paczkomatId));
  const additionalCarriers: AdditionalLabelCarrierOption[] = useMemo(() => {
    if (additional === undefined) return [];
    const all = connectionsQuery.data ?? [];
    const baseConnection = all.find((c) => c.id === additionalBase?.connectionId);
    return all
      .filter(
        (c) =>
          c.status === 'active' &&
          c.supportedCapabilities.includes('ShippingProviderManager') &&
          c.enabledCapabilities.includes('ShippingProviderManager') &&
          (!additionalPickupRestricted || c.platformType === baseConnection?.platformType),
      )
      .map((c) => ({
        id: c.id,
        label:
          c.id === additionalBase?.connectionId && additionalBase
            ? interpolate(additionalCopy.carrierSame, {
                name: c.name,
                number:
                  additionalBase.trackingNumber ??
                  additionalBase.providerShipmentId ??
                  additionalBase.id,
              })
            : c.name,
      }));
  }, [additional, connectionsQuery.data, additionalBase, additionalPickupRestricted, additionalCopy]);
  const sourceConnection = (connectionsQuery.data ?? []).find(
    (c) => c.id === order.sourceConnectionId,
  );
  // #4739: a sales channel that finds the parcel by itself shows it only for a
  // label from its own carrier. The backend judges each carrier; the operator
  // may still buy the label.
  const parcelLinkQuery = useParcelLinkQuery(order.sourceConnectionId, {
    enabled: additional !== undefined,
  });
  const additionalCarrierNotice = (
    <ParcelLinkWarning
      sourcePlatformType={sourceConnection?.platformType}
      verdict={parcelLinkVerdictOf(parcelLinkQuery.data, additionalChoice.connectionId)}
      carrierOnlyMethod={(parcelLinkQuery.data?.carrierOnlyDeliveryMethods ?? []).includes(
        snapshot.shipping?.methodId ?? '',
      )}
    />
  );
  // Trait-driven, not a literal `platformType === 'allegro'` compare (#893):
  // any platform whose pickup-point resolves asynchronously opts in via the
  // `pickupPointResolvesAsync` PlatformContribution slot. `usePlatform` is a
  // hook — keep this call unconditional at the top of the component.
  const sourcePlatform = usePlatform(sourceConnection?.platformType);
  const sourcePlatformName = sourcePlatform?.shortLabel ?? sourcePlatform?.displayName;
  // E-59: an operator who changed the delivery method in OpenLinker and left no
  // pickup point removed it on purpose. Allegro is not going to supply one, so
  // "waiting for Allegro" would be false and its Retry button would do nothing.
  const pickupRemovedInOpenLinker = !hasPickupPoint && order.edits?.deliveryMethod != null;
  const showPickupRetryHint =
    !hasPickupPoint &&
    !pickupRemovedInOpenLinker &&
    !isLikelyCourier &&
    sourcePlatform?.pickupPointResolvesAsync === true &&
    isWithinPickupPointRetryWindow(order.createdAt);
  const [pickupRetryInFlight, setPickupRetryInFlight] = useState(false);
  const handlePickupRetry = async (): Promise<void> => {
    setPickupRetryInFlight(true);
    try {
      // Re-pull the order detail; the order-detail page rerenders this
      // form with the fresh `order` prop and the snapshot re-parses.
      await queryClient.invalidateQueries({
        queryKey: ordersQueryKeys.detail(order.internalOrderId),
      });
    } finally {
      setPickupRetryInFlight(false);
    }
  };

  const form = useForm<GenerateLabelFormValues, undefined, GenerateLabelFormSubmission>({
    defaultValues: {
      // Numeric fields bind to native `<input type="number">`, which RHF sees
      // as strings; `z.coerce.number()` converts at submit. Initial `''` is
      // assignable to `unknown` (the Zod input shape for coerce.number), so
      // no cast is needed.
      length: '',
      width: '',
      height: '',
      weightGrams: '',
      // Allegro flow: paczkomatId is pre-filled buyer-selected AND rendered
      // read-only (`paczkomatIsBuyerSelected` below) — it must never show
      // anything but the buyer's actual current selection, so
      // `snapshot.pickupPoint?.id` wins here. InPost flow: no buyer-selected
      // point exists, so a #1826 retry deep-link's `initialPaczkomatId` (the
      // failed shipment's own persisted, operator-typed locker id) pre-fills
      // the editable field instead of leaving the operator to retype it.
      paczkomatId: snapshot.pickupPoint?.id ?? initialPaczkomatId ?? '',
      // Locker size — required by the BE for paczkomat shipments (#764).
      lockerTemplate: 'medium',
      // COD (#1435) — payment-status-driven. The amount is sourced from the
      // order (Allegro) for a COD order; these fields back only the fallback
      // manual input shown for a COD order with no sourced amount.
      codAmount: '',
      // Default the currency from the order (#1569), clamped to a currency any
      // carrier accepts; the routed-carrier effect below narrows it further once
      // the routing rules resolve.
      codCurrency: clampCodCurrency(snapshot.totals?.currency, COD_CURRENCY_VALUES),
      // Declared-value / insurance (#1542): defaults to the order total (#4450) when the
      // order is priced in a currency insurance accepts; blank ⇒ none.
      insuredAmount: defaultInsuredAmount(snapshot),
      insuredCurrency: 'PLN',
    },
    resolver: zodResolver(schema),
  });

  // Cache the `register('length')` call so the spread and the explicit-ref
  // callback share the same RHF ref function (don't create two parallel
  // registrations against the same field — tech-review IMPORTANT fix).
  const lengthRegister = form.register('length');
  const widthRegister = form.register('width');
  const heightRegister = form.register('height');
  const weightRegister = form.register('weightGrams');
  const paczkomatRegister = form.register('paczkomatId');
  const codAmountRegister = form.register('codAmount');
  const codCurrencyRegister = form.register('codCurrency');
  const insuredAmountRegister = form.register('insuredAmount');
  const insuredCurrencyRegister = form.register('insuredCurrency');
  // Locker size is driven imperatively via a segmented control (#1425). The
  // registration is bound to a hidden input at the control (so RHF holds a real
  // ref and tracks the field); the pressed state is set via `setValue` and read
  // via `watch`.
  const lockerTemplateRegister = form.register('lockerTemplate');
  const lockerTemplate = form.watch('lockerTemplate');

  // Default parcel of the routing rule this delivery method matches (#3652),
  // carried on the order itself (#3958). Prefill when the profile arrives or
  // changes and never overwrite a field the operator already touched. No profile -> no-op,
  // leaving the empty fields and 'medium' locker size exactly as before.
  const routedParcel = useRoutedParcelProfile(order.deliveryResolution);
  useEffect(() => {
    if (!routedParcel) return;
    const dirty = form.formState.dirtyFields;
    const opts = { shouldDirty: false, shouldValidate: false } as const;
    if (routedParcel.lengthMm !== undefined && !dirty.length) form.setValue('length', routedParcel.lengthMm, opts);
    if (routedParcel.widthMm !== undefined && !dirty.width) form.setValue('width', routedParcel.widthMm, opts);
    if (routedParcel.heightMm !== undefined && !dirty.height) form.setValue('height', routedParcel.heightMm, opts);
    if (routedParcel.weightGrams !== undefined && !dirty.weightGrams) {
      form.setValue('weightGrams', routedParcel.weightGrams, opts);
    }
    const template = routedParcel.template;
    if (
      template !== undefined &&
      !dirty.lockerTemplate &&
      (LOCKER_TEMPLATE_VALUES as readonly string[]).includes(template)
    ) {
      form.setValue('lockerTemplate', template as LockerTemplate, opts);
    }
    // Prefill only when the routed profile changes: form is stable and
    // formState is read imperatively at effect time.
  }, [routedParcel]);

  // COD is driven by the order's payment status + the source-reported amount
  // (#1435). The gate is a block-list on the one prepaid status, not an
  // allow-list, so a source that reports no payment keeps the manual-COD path
  // (#966). Since #3294 every order source that can identify a COD order states
  // the amount itself (Allegro, Erli, PrestaShop, WooCommerce, Shoper); a source
  // or gateway it cannot identify - an unrecognised plugin slug, say - stays on
  // the manual path rather than guessing. States:
  //   - COD + sourced amount            → read-only "from the order" panel; submit
  //                                       sends the sourced amount.
  //   - COD + no sourced amount         → fallback manual input.
  //   - unknown / unreported payment    → fallback manual input (DPD/PrestaShop
  //                                       operator-typed COD, as before).
  //   - explicitly prepaid (`paid`) /   → NO COD UI, submit sends no cod.
  //     dispatch-blocked (awaiting/refunded, already blocked upstream)
  const paymentStatus = snapshot.paymentStatus;
  const sourcedCod = snapshot.codToCollect;
  const isCodOrder = paymentStatus === 'cod';
  // COD surface is allowed unless the order is explicitly prepaid or otherwise
  // payment-blocked (awaiting/refunded never dispatch, but stay defensive here).
  const codAllowed =
    paymentStatus !== 'paid' && paymentStatus !== 'awaiting' && paymentStatus !== 'refunded';
  // The read-only "from the order" panel only applies to a COD order whose
  // source stated the amount; every other allowed state uses the input.
  const showSourcedCod = isCodOrder && sourcedCod !== undefined;

  // COD currency scoping (#1569). Predict the carrier this order's delivery
  // method routes to, then scope the editable currency set to what that carrier
  // accepts. Unknown carrier ⇒ the full union (adapter preflight is the
  // backstop). Only relevant for the editable fallback field, not the read-only
  // sourced panel.
  const orderCurrency = snapshot.totals?.currency;
  const routedCarrierPlatform = useRoutedCarrierPlatform(order.deliveryResolution);
  // A broker (#4501) ships the pickup flow through the carrier it routes to, so
  // the point is not an InPost locker: name it neutrally and drop the locker size.
  const brokerRoute = usePlatform(routedCarrierPlatform)?.isShippingBroker === true;
  const pickupFieldLabel = brokerRoute ? SHIPPING_METHOD_LABEL.pickup : lockerPointLabel;
  const showLockerSize = shippingMethod === 'paczkomat' && !brokerRoute;
  const allowedCodCurrencies = useMemo(
    () => codCurrenciesForPlatform(routedCarrierPlatform),
    [routedCarrierPlatform],
  );
  const codCurrencyValue = form.watch('codCurrency');
  const insuredAmountValue = form.watch('insuredAmount');
  const insuredCurrencyValue = form.watch('insuredCurrency');
  // Once insurance has shown an error it stays expanded, so fixing it never collapses the field mid-edit.
  const insuranceOpenRef = useRef(false);
  if (form.formState.errors.insuredAmount) insuranceOpenRef.current = true;
  // Coerce the selection when the routed carrier doesn't accept it (e.g. a CZK
  // order routed to InPost, PLN-only): prefer the order currency, else the
  // carrier's default. Keeps the FE from submitting a currency the carrier will
  // reject at preflight.
  useEffect(() => {
    if (!codAllowed || showSourcedCod) return;
    const allowed = allowedCodCurrencies as readonly string[];
    if (codCurrencyValue !== undefined && allowed.includes(codCurrencyValue)) return;
    form.setValue(
      'codCurrency',
      clampCodCurrency(orderCurrency ?? codCurrencyValue, allowedCodCurrencies),
      { shouldValidate: false },
    );
  }, [allowedCodCurrencies, codCurrencyValue, codAllowed, showSourcedCod, orderCurrency, form]);

  // COD currency caption (#1569). Frames the currency as what the courier
  // collects at delivery, warns when the routed carrier can't collect in the
  // order currency (coercion), and only shows the "set from the order" hint
  // until the operator manually re-picks a currency.
  function renderCodCaption(): ReactElement | null {
    const effectiveCurrency = codCurrencyValue ?? allowedCodCurrencies[0];
    const currencyDirty = form.formState.dirtyFields.codCurrency;
    if (orderCurrency && effectiveCurrency && effectiveCurrency !== orderCurrency) {
      return (
        <p className="generate-label-form__cod-caption">
          {interpolate(copy.cod.captionMismatch, { orderCurrency, currency: effectiveCurrency })}
        </p>
      );
    }
    if (allowedCodCurrencies.length <= 1) {
      return (
        <p className="generate-label-form__cod-caption">
          {interpolate(copy.cod.captionOnly, { currency: effectiveCurrency ?? '' })}
        </p>
      );
    }
    if (orderCurrency && !currencyDirty) {
      return (
        <p className="generate-label-form__cod-caption">
          {interpolate(copy.cod.captionFromOrder, { currency: orderCurrency })}
        </p>
      );
    }
    return null;
  }

  // Focus first input on mount (a11y - focus enters the dialog's first field).
  const firstInputRef = useRef<HTMLInputElement | null>(null);
  const dimsBaseId = useId();
  useEffect(() => {
    firstInputRef.current?.focus();
  }, []);

  // Show the "Allegro is still processing" notice after 5s of pending.
  const [showSlowNotice, setShowSlowNotice] = useState(false);
  useEffect(() => {
    if (!mutation.isPending) {
      setShowSlowNotice(false);
      return;
    }
    const timer = setTimeout(() => setShowSlowNotice(true), SLOW_NOTICE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [mutation.isPending]);

  const onSubmit: SubmitHandler<GenerateLabelFormSubmission> = async (values) => {
    // No ReadOnlyLock exists in this chain (#1788) — fire directly on a real
    // submit attempt, not via a locked-wrapper click.
    captureDemoEvent('demo_label_generate_attempted', {
      carrier: routedCarrierPlatform ?? 'unknown',
    });
    // COD payload by state (#1435). Prepaid / blocked orders never send COD; a
    // marketplace-sourced amount is sent verbatim; otherwise the operator-typed
    // amount is honoured (COD-unsourced marketplace order, or an unreported-
    // payment source like PrestaShop/DPD). The BE re-enforces the gate — the FE
    // is not authorization — but sending the right shape keeps the two aligned.
    const cod = !codAllowed
      ? undefined
      : showSourcedCod && sourcedCod
        ? { amount: sourcedCod.amount, currency: sourcedCod.currency }
        : values.codAmount && values.codAmount.length > 0
          ? { amount: values.codAmount, currency: values.codCurrency ?? 'PLN' }
          : undefined;

    // Declared-value / insurance (#1542) — operator-supplied, not payment-gated
    // (unlike COD). Blank amount ⇒ no insurance. The BE mapper re-validates the
    // amount/currency and rejects a non-PLN insured value.
    const insuredValue =
      values.insuredAmount && values.insuredAmount.length > 0
        ? { amount: values.insuredAmount, currency: values.insuredCurrency ?? 'PLN' }
        : undefined;

    const input: GenerateLabelInput = {
      sourceConnectionId: order.sourceConnectionId,
      ...buildDispatchItem({
        order,
        snapshot,
        shippingMethod,
        parcel: {
          length: values.length,
          width: values.width,
          height: values.height,
          weightGrams: values.weightGrams,
          template: showLockerSize ? values.lockerTemplate : undefined,
        },
        paczkomatId: values.paczkomatId,
        cod,
        insuredValue,
      }),
      ...(additional !== undefined
        ? {
            additionalLabel: {
              reason: additionalChoice.reason,
              replacesShipmentId:
                additionalChoice.reason === 'replacement'
                  ? (additionalChoice.replacesShipmentId ?? undefined)
                  : undefined,
              connectionId: additionalChoice.connectionId || undefined,
              ...(proceedIfNotCancelled.current ? { proceedIfNotCancelled: true } : {}),
            },
          }
        : {}),
    };
    try {
      const result = await mutation.mutateAsync(input);
      if (result.kind === 'dispatched') {
        showToast({
          tone: 'success',
          title: copy.toast.generatedTitle,
          description: copy.toast.generatedBody,
        });
        // Auto-download the freshly-issued label (AC: "download triggered
        // immediately after successful generation"). Imperative + guarded on the
        // returned result so it fires exactly once per issuance — NOT a reactive
        // effect, which would re-fire on the post-success query invalidation.
        if (result.shipment?.labelPdfRef) {
          const shipmentId = result.shipment.id;
          void labelDownload.download(shipmentId).then((downloadResult) => {
            if (!downloadResult.ok) {
              // The label WAS bought (the toast above already said so) - only
              // the fetch failed. The title must never suggest generation
              // itself failed, or the operator will retry the whole form and
              // risk a second dispatch. The mapper's description carries the
              // actual "what next" (retry / not now / needs admin).
              const mapped = resolveLabelDownloadError(downloadResult.error);
              showToast({
                tone: mapped.tone,
                title: mapped.pending ? mapped.title : copy.toast.downloadFailed,
                description: mapped.description,
              });
            }
          });
        }
      } else {
        // omp_fulfilled (#953): the destination store fulfils this order — no OL
        // shipment or label is created (also the default path when no
        // fulfillment-routing rule matches). Don't claim a label was generated.
        showToast({
          tone: 'info',
          title: copy.toast.destinationTitle,
          description: copy.toast.destinationBody,
        });
      }
      form.reset();
      onSuccess();
    } catch {
      // Surfaced via `mutation.error` below.
    }
  };

  const validationMessages = collectValidationMessages(form.formState.errors);

  // Field labels (paczkomatId is operator-typed for InPost, pre-filled
  // read-only display for Allegro — distinguish copy via shippingMethod).
  const pointReplaceable = pickupPointEditable || pointRefused;
  const paczkomatIsBuyerSelected =
    shippingMethod === 'paczkomat' && hasPickupPoint && !pointReplaceable;

  const submitDisabled =
    mutation.isPending ||
    missingFields.length > 0 ||
    (additional !== undefined &&
      (additionalChoice.connectionId === '' ||
        (additionalChoice.reason === 'replacement' && additionalChoice.replacesShipmentId === null)));
  const additionalRefusal = additionalRefusalMessage(mutation.error, additionalCopy.refused);
  // The cancel went through and the new label did not: say so, from the
  // refreshed list rather than from the error, which cannot tell the two apart.
  const replacedNow =
    additional !== undefined && additionalChoice.reason === 'replacement'
      ? additional.shipments.find((s) => s.id === additionalChoice.replacesShipmentId)
      : undefined;
  const oldLabelCancelled =
    mutation.error !== null && replacedNow !== undefined && replacedNow.status === 'cancelled';
  // The carrier did not (or cannot) cancel the old label: offer to buy anyway.
  const offerBuyAnyway =
    additional !== undefined &&
    additionalChoice.reason === 'replacement' &&
    mutation.error instanceof ApiError &&
    (mutation.error.code === 'REPLACEMENT_CANCEL_FAILED' ||
      (mutation.error.code === 'ADDITIONAL_LABEL_REFUSED' &&
        mutation.error.params.refusal === 'replacement-not-supported'));
  // A retried replacement cancels nothing: its old label already is cancelled.
  const retryingReplacement =
    additionalChoice.reason === 'replacement' &&
    awaitingRetry.some((s) => s.id === additionalChoice.replacesShipmentId);
  const submitLabel =
    additional === undefined
      ? copy.submit
      : retryingReplacement
        ? additionalCopy.submitRetryReplace
        : additionalChoice.reason === 'replacement'
          ? additionalCopy.submitReplace
          : additionalCopy.submitSecond;
  const carrierDetail = carrierRejectionDetail(mutation.error);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        // A pending submit is a carrier purchase in flight; closing would hide its outcome.
        if (!open && !mutation.isPending) onCancel();
      }}
    >
      <DialogContent className="generate-label-dialog" aria-describedby={undefined}>
        <form
          onSubmit={(e) => {
            void form.handleSubmit(onSubmit)(e);
          }}
          noValidate
          className="generate-label-form"
        >
          <DialogTitle>{additional !== undefined ? additionalCopy.heading : copy.heading}</DialogTitle>

          {/* AC-3 retry hint (#839) — Allegro-source order whose pickup-point
              hasn't arrived yet. Non-blocking: operator can still proceed with
              the kurier fallback, or refetch to see if Allegro has caught up. */}
          {pickupRemovedInOpenLinker && !isLikelyCourier ? (
            <Alert tone="info" className="generate-label-form__pickup-removed">
              <strong>{copy.pickupRemoved.title}</strong>
              <p>{copy.pickupRemoved.body}</p>
            </Alert>
          ) : null}

          {showPickupRetryHint ? (
            <Alert tone="info" className="generate-label-form__pickup-retry">
              <strong>{copy.pickupRetry.title}</strong>
              <p>
                {interpolate(copy.pickupRetry.body, { provider: sourcePlatformName ?? '' })}
              </p>
              <Button
                type="button"
                tone="secondary"
                className="button--sm"
                onClick={() => {
                  void handlePickupRetry();
                }}
                disabled={pickupRetryInFlight}
              >
                {pickupRetryInFlight ? copy.pickupRetry.retrying : copy.pickupRetry.retry}
              </Button>
            </Alert>
          ) : null}

          {/* Pre-flight gate (tech-review BLOCKING fix) — missing snapshot fields
              block submission so the operator can't fire a doomed BE call. */}
          {missingFields.length > 0 ? (
            <Alert tone="warning" className="generate-label-form__missing">
              <strong>{copy.missing.title}</strong>
              <ul className="generate-label-form__missing-list">
                {missingFields.map((field) => (
                  <li key={field.id}>{missingFieldMessage(field.id, ordersCopy.dispatchInput)}</li>
                ))}
              </ul>
              <p className="generate-label-form__missing-hint">{copy.missing.hint}</p>
            </Alert>
          ) : null}

          {/* API error at top (#1806) — the generic carrier message always
              renders; a structured per-field breakdown (e.g. ShipX
              `details.fieldErrors`) is appended underneath when the mutation
              error carries one, so the operator knows exactly what to fix.
              A carrier support reference (`traceId`, e.g. DPD's undiagnosable
              `NOT_PROCESSED`, #1800) renders last when present, so the operator
              can quote it to carrier support without a log dive. */}
          {mutation.error ? (
            <Alert tone="error" className="generate-label-form__error">
              <p className="generate-label-form__error-message">
                {describeApiError(mutation.error, 'orders')}
              </p>
              {carrierDetail ? (
                <p className="generate-label-form__error-detail">{interpolate(technicalDetails, { details: carrierDetail })}</p>
              ) : null}
              {additionalRefusal ? (
                <p className="generate-label-form__error-detail">{additionalRefusal}</p>
              ) : null}
              {oldLabelCancelled && replacedNow ? (
                <p className="generate-label-form__error-detail">
                  {interpolate(additionalCopy.oldCancelled, {
                    number: replacedNow.trackingNumber ?? replacedNow.id,
                  })}
                </p>
              ) : null}
              {offerBuyAnyway ? (
                <div className="generate-label-form__buy-anyway">
                  <p>{additionalCopy.buyAnywayBody}</p>
                  <Button
                    type="button"
                    tone="secondary"
                    className="button--sm"
                    disabled={mutation.isPending}
                    onClick={() => {
                      proceedIfNotCancelled.current = true;
                      void form.handleSubmit(onSubmit)();
                    }}
                  >
                    {additionalCopy.buyAnyway}
                  </Button>
                </div>
              ) : null}
              <StructuredErrorList errors={extractShippingFieldErrors(mutation.error)} />
              <ShippingTraceReference traceId={extractShippingTraceId(mutation.error)} />
            </Alert>
          ) : null}

          {/* Validation summary after first submit */}
          {form.formState.submitCount > 0 && validationMessages.length > 0 ? (
            <FormErrorSummary errors={validationMessages} />
          ) : null}

          <fieldset disabled={mutation.isPending} className="generate-label-form__fieldset">
            {additional !== undefined && (liveLabels.length > 0 || awaitingRetry.length > 0) ? (
              <AdditionalLabelFields
                value={additionalChoice}
                onChange={(next) => {
                  proceedIfNotCancelled.current = false;
                  setAdditionalChoice(next);
                }}
                labels={liveLabels}
                replaceable={replaceableLabels}
                carriers={additionalCarriers}
                pickupRestricted={additionalPickupRestricted}
                carrierNotice={additionalCarrierNotice}
              />
            ) : null}
            {/* Recipient — reference display, never editable. */}
            {/* Collapsed by default (#4450): read-only reference, and the dialog should fit without scrolling. */}
            <ProviderDetails
              summary={interpolate(copy.recipient.summary, {
                who: recipientSummary(snapshot) ?? copy.recipient.noPrefill,
              })}
              sourceTag={snapshot.shipping?.methodName ?? ''}
              open={recipientSummary(snapshot) === null ? true : undefined}
            >
              <div className="generate-label-form__recipient">
                <KeyValueList items={recipient} />
              </div>
            </ProviderDetails>

            {/* What goes in the box. A bundle order ships its components, not the
                bundle line, so the operator sizing the parcel sees them here. */}
            {packComponents.length > 0 ? (
              <div className="ux-pack-list" data-testid="label-pack-list">
                <p className="generate-label-form__section-label">{bundleCopy.order.packTitle}</p>
                {(order.bundleLines ?? []).map((bundle) => {
                  const soldLine = snapshot.items.find((item) => item.id === bundle.lineId);
                  return (
                    <div key={bundle.lineId} className="ux-pack-list__group">
                      {soldLine ? (
                        <p className="ux-pack-list__bundle">
                          {interpolate(bundleCopy.order.packBundle, {
                            name: soldLine.name ?? bundle.bundleVariantId,
                            qty: soldLine.quantity,
                          })}
                        </p>
                      ) : null}
                      <ul>
                        {bundle.components.map((component) => (
                          <li key={component.lineId}>
                            <span>{component.name ?? component.sku ?? component.variantId}</span>
                            <strong>{plural(component.quantity, ordersCopy.generateLabelForm.packPieces)}</strong>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
                <p className="ux-pack-list__hint">{bundleCopy.order.packHint}</p>
              </div>
            ) : null}

            {/* Dimensions composite (3 inputs in one labeled row). FormField only
                accepts a single control child, so render the composite directly
                against the same `.form-field` / `.form-field__label` markup the
                primitive uses. */}
            <div className="form-field">
              <label className="form-field__label" htmlFor={`${dimsBaseId}-length`}>
                {copy.dimensions.label}
              </label>
              <p className="form-field__description">{copy.dimensions.description}</p>
              <div className="generate-label-form__dimensions">
                <Input
                  {...lengthRegister}
                  id={`${dimsBaseId}-length`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  placeholder={copy.dimensions.lengthPlaceholder}
                  aria-label={copy.dimensions.lengthAria}
                  ref={(el) => {
                    lengthRegister.ref(el);
                    firstInputRef.current = el;
                  }}
                  invalid={Boolean(form.formState.errors.length)}
                />
                <Input
                  {...widthRegister}
                  id={`${dimsBaseId}-width`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  placeholder={copy.dimensions.widthPlaceholder}
                  aria-label={copy.dimensions.widthAria}
                  invalid={Boolean(form.formState.errors.width)}
                />
                <Input
                  {...heightRegister}
                  id={`${dimsBaseId}-height`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  placeholder={copy.dimensions.heightPlaceholder}
                  aria-label={copy.dimensions.heightAria}
                  invalid={Boolean(form.formState.errors.height)}
                />
              </div>
              <FieldError
                id={`${dimsBaseId}-error`}
                message={
                  form.formState.errors.length?.message ??
                  form.formState.errors.width?.message ??
                  form.formState.errors.height?.message
                }
              />
            </div>

            <FormField
              label={copy.weight}
              name="weightGrams"
              error={form.formState.errors.weightGrams?.message}
            >
              <Input
                {...weightRegister}
                type="number"
                inputMode="numeric"
                min={1}
                invalid={Boolean(form.formState.errors.weightGrams)}
              />
            </FormField>
            {routedParcel?.weightGrams !== undefined && !form.formState.dirtyFields.weightGrams ? (
              <p className="form-field__description" data-testid="label-weight-from-rule">
                {copy.weightFromRule}
              </p>
            ) : null}

            {shippingMethod === 'paczkomat' ? (
              <FormField
                label={pickupFieldLabel}
                name="paczkomatId"
                description={
                  pointReplaceable && hasPickupPoint
                    ? interpolate(copy.pickup.replaceRefused, {
                        id: snapshot.pickupPoint?.id ?? '',
                        pointKind: pickupFieldLabel,
                      })
                    : paczkomatIsBuyerSelected
                    ? sourcePlatformName
                      ? interpolate(copy.pickup.buyerSelectedVia, {
                          provider: sourcePlatformName,
                        })
                      : copy.pickup.buyerSelected
                    : interpolate(copy.pickup.typeCode, { pointKind: pickupFieldLabel })
                }
                error={form.formState.errors.paczkomatId?.message}
              >
                <Input
                  {...paczkomatRegister}
                  readOnly={paczkomatIsBuyerSelected}
                  aria-readonly={paczkomatIsBuyerSelected ? 'true' : undefined}
                  placeholder={paczkomatIsBuyerSelected ? undefined : 'POZ08A'}
                />
              </FormField>
            ) : null}

            {/* Locker size (#1425) — the shared SegmentedControl replacing the
                Select. Multi-child, so it renders the `.form-field` markup directly
                (like the dimensions composite) rather than through FormField, which
                clones a single control child. The group is labelled by aria-label
                and wired to its description + error via aria-describedby /
                aria-errormessage; driven imperatively via `setValue`, with a hidden
                registered input keeping the field tracked by RHF. */}
            {showLockerSize ? (
              <div className="form-field">
                <span className="form-field__label">{copy.lockerSize.label}</span>
                <p className="form-field__description" id="lockerTemplate-description">
                  {copy.lockerSize.description}
                </p>
                <SegmentedControl
                  aria-label={copy.lockerSize.label}
                  aria-describedby="lockerTemplate-description"
                  aria-invalid={form.formState.errors.lockerTemplate ? true : undefined}
                  aria-errormessage={
                    form.formState.errors.lockerTemplate ? 'lockerTemplate-error' : undefined
                  }
                  value={lockerTemplate ?? 'medium'}
                  onChange={(t) => form.setValue('lockerTemplate', t, { shouldValidate: true })}
                  options={LOCKER_TEMPLATE_VALUES.map((t) => ({
                    value: t,
                    label: copy.lockerSize.options[t],
                    hint: LOCKER_TEMPLATE_GABARYT[t],
                  }))}
                />
                <input type="hidden" {...lockerTemplateRegister} />
                <FieldError
                  id="lockerTemplate-error"
                  message={form.formState.errors.lockerTemplate?.message}
                />
              </div>
            ) : null}

            {/* Cash on delivery (#1435) — payment-status-driven. Explicitly prepaid
                (and dispatch-blocked) orders render nothing. A marketplace COD order
                shows the read-only sourced amount ("from the order"); a COD order with
                no sourced amount, or a source that doesn't report payment
                (PrestaShop / DPD / legacy), shows a manual input (the operator-typed
                path, #966). */}
            {codAllowed ? (
              <div className="form-field generate-label-form__cod-panel">
                <div className="generate-label-form__cod-head">
                  <StatusBadge tone="warning" withDot>
                    {copy.cod.badge}
                  </StatusBadge>
                  {showSourcedCod ? (
                    <span className="generate-label-form__cod-source">{copy.cod.fromOrder}</span>
                  ) : null}
                </div>

                {showSourcedCod && sourcedCod ? (
                  <>
                    <p className="generate-label-form__cod-amount tabular">
                      {interpolate(copy.cod.sourcedAmount, {
                        amount: sourcedCod.amount,
                        currency: sourcedCod.currency,
                      })}
                    </p>
                    <p className="generate-label-form__cod-note">{copy.cod.sourcedNote}</p>
                  </>
                ) : (
                  <>
                    <p className="generate-label-form__cod-note">
                      {isCodOrder ? copy.cod.manualCodOrder : copy.cod.manualOptional}
                    </p>
                    {/* Amount + currency as one control (#1569). The currency
                        defaults from the order and is scoped to the routed carrier:
                        a borderless select when the carrier takes several
                        currencies, a static suffix when it takes just one. */}
                    <div className="generate-label-form__money">
                      <Input
                        {...codAmountRegister}
                        className="generate-label-form__money-amount"
                        inputMode="decimal"
                        placeholder="129.90"
                        aria-label={
                          allowedCodCurrencies.length > 1
                            ? copy.cod.amountAria
                            : interpolate(copy.cod.amountAriaIn, {
                                currency: allowedCodCurrencies[0] ?? '',
                              })
                        }
                        invalid={Boolean(form.formState.errors.codAmount)}
                      />
                      {allowedCodCurrencies.length > 1 ? (
                        <Select
                          {...codCurrencyRegister}
                          className="generate-label-form__money-ccy"
                          aria-label={copy.cod.currencyAria}
                        >
                          {allowedCodCurrencies.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <span className="generate-label-form__money-ccy--static" aria-hidden="true">
                          {allowedCodCurrencies[0]}
                        </span>
                      )}
                    </div>
                    <FieldError id="cod-error" message={form.formState.errors.codAmount?.message} />
                    {renderCodCaption()}
                  </>
                )}
              </div>
            ) : null}

            {/* Declared value / insurance (#1542) — operator-supplied, always
                available (not payment-gated, unlike COD). Blank amount ⇒ no
                insurance. Insurance-incapable carriers ignore it server-side; InPost
                ShipX translates it to its `insurance` object. */}
            <ProviderDetails
              summary={interpolate(copy.insurance.summary, {
                value: insuredAmountValue?.trim()
                  ? `${insuredAmountValue.trim()} ${insuredCurrencyValue}`
                  : copy.insurance.none,
              })}
              sourceTag={copy.insurance.optional}
              open={insuranceOpenRef.current ? true : undefined}
            >
              <div className="form-field generate-label-form__insured-panel">
                <p className="generate-label-form__insured-note">{copy.insurance.note}</p>
                <div className="generate-label-form__insured">
                  <Input
                    {...insuredAmountRegister}
                    inputMode="decimal"
                    placeholder="150.00"
                    aria-label={copy.insurance.amountAria}
                    invalid={Boolean(form.formState.errors.insuredAmount)}
                  />
                  <Select {...insuredCurrencyRegister} aria-label={copy.insurance.currencyAria}>
                    {INSURED_CURRENCY_VALUES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </div>
                <FieldError
                  id="insured-error"
                  message={form.formState.errors.insuredAmount?.message}
                />
              </div>
            </ProviderDetails>

            {showSlowNotice ? (
              <div role="status" aria-live="polite" className="generate-label-form__slow-notice">
                {copy.slowNotice}
              </div>
            ) : null}
          </fieldset>

          <div className="generate-label-form__actions">
            <Button type="button" tone="ghost" onClick={onCancel} disabled={mutation.isPending}>
              {copy.cancel}
            </Button>
            <Button type="submit" tone="primary" disabled={submitDisabled}>
              {mutation.isPending ? copy.submitting : submitLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The carrier's own words for a refused label (`SHIPPING_PROVIDER_*`). The
 * coded sentence only names the carrier; what it objected to (e.g. DPD's
 * `NOT_PROCESSED` text) travels in `message` alone and is what the operator
 * quotes to carrier support, so it stays visible, labelled as untranslated.
 */
function carrierRejectionDetail(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (error.code !== 'SHIPPING_PROVIDER_REJECTED' && error.code !== 'SHIPPING_PROVIDER_AUTH_FAILED') {
    return undefined;
  }
  // eslint-disable-next-line no-restricted-syntax -- the carrier's own words, shown beside describeApiError under the untranslated technical-details label
  return error.message.length > 0 ? error.message : undefined;
}

/** The operator-facing reason an additional label (#4467) was refused, if this error is one. */
function additionalRefusalMessage(
  error: unknown,
  refused: Readonly<Record<string, string>>,
): string | undefined {
  if (!(error instanceof ApiError) || error.code !== 'ADDITIONAL_LABEL_REFUSED') return undefined;
  const refusal = error.params.refusal;
  return typeof refusal === 'string' ? refused[refusal] : undefined;
}

/** The carrier's own refusal code (`target_point`, ...) from a label purchase error, if any. */
function rejectionProviderCode(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.code !== 'SHIPPING_PROVIDER_REJECTED') return undefined;
  const details = error.details;
  if (typeof details !== 'object' || details === null) return undefined;
  const code = (details as { providerCode?: unknown }).providerCode;
  return typeof code === 'string' ? code : undefined;
}

/** The order total as a declared value, or '' when the order's currency cannot be insured. */
function defaultInsuredAmount(snapshot: ParsedOrderSnapshot): string {
  const totals = snapshot.totals;
  if (!totals || totals.total <= 0) return '';
  if (!(INSURED_CURRENCY_VALUES as readonly string[]).includes(totals.currency)) return '';
  return totals.total.toFixed(2);
}

/** One line for the collapsed recipient row, or null when the order carries no address to show. */
function recipientSummary(snapshot: ParsedOrderSnapshot): string | null {
  const a = snapshot.shippingAddress;
  const name = [a?.firstName, a?.lastName].filter(Boolean).join(' ').trim();
  const parts = [name, a?.city].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

function buildRecipientPreview(
  snapshot: ParsedOrderSnapshot,
  copy: GenerateLabelCopy['recipient'],
): KeyValueItem[] {
  const items: KeyValueItem[] = [];
  const a = snapshot.shippingAddress;

  const nameParts = [a?.firstName, a?.lastName].filter(Boolean).join(' ').trim();
  if (nameParts) items.push({ id: 'name', label: copy.name, value: nameParts });
  if (snapshot.customerEmail) {
    items.push({ id: 'email', label: copy.email, value: snapshot.customerEmail, mono: true });
  }
  if (a?.phone) items.push({ id: 'phone', label: copy.phone, value: a.phone, mono: true });
  if (a) {
    const line1 = a.address1;
    const line2 = [a.postalCode, a.city, a.country].filter(Boolean).join(', ');
    items.push({ id: 'addr1', label: copy.street, value: line1 });
    items.push({ id: 'addr2', label: copy.city, value: line2 });
  }
  if (snapshot.shipping?.methodName) {
    items.push({ id: 'method', label: copy.method, value: snapshot.shipping.methodName });
  }

  if (items.length === 0) {
    items.push({
      id: 'noPrefill',
      label: copy.sectionLabel,
      value: copy.noPrefill,
    });
  }

  return items;
}

function collectValidationMessages(
  errors: ReturnType<typeof useForm<GenerateLabelFormValues>>['formState']['errors'],
): string[] {
  const messages: string[] = [];
  for (const key of Object.keys(errors) as (keyof GenerateLabelFormValues)[]) {
    const message = errors[key]?.message;
    if (typeof message === 'string') messages.push(message);
  }
  return messages;
}

/**
 * Carrier support reference (#1800). Renders the carrier-assigned `traceId`
 * (e.g. DPD's, surfaced on an undiagnosable `NOT_PROCESSED` rejection) via the
 * shared `CopyableId` primitive so the operator can copy it and quote it to
 * carrier support. Renders nothing when the error carries no trace id, so the
 * caller can pass `extractShippingTraceId(...)` unconditionally.
 */
function ShippingTraceReference({ traceId }: { traceId: string | null }): ReactElement | null {
  const copy = useMessages('orders').generateLabelForm;
  if (traceId === null) return null;

  return (
    <p className="generate-label-form__error-trace">
      {copy.traceReference} <CopyableId id={traceId} />
    </p>
  );
}
