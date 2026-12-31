/**
 * LabelCard
 *
 * The one card that says where a shipment label stands, for the bench
 * (`variant="bench"`: print first, a state line, no office actions) and for the
 * order detail (`variant="panel"`: badge, rail, facts, callout). Both read the
 * same `resolveLabelCardState`, so they cannot disagree about one order.
 *
 * The card decides nothing and fetches nothing. The host maps its data into a
 * `LabelCardInput` and passes what only it knows (the connection chip, the
 * delivery address, the carrier's own words) as props.
 *
 * @module apps/web/src/features/shipments/components
 */
import type { ReactElement, ReactNode } from 'react';
import { useMessages } from '../../../shared/i18n';
import { interpolate } from '../../../shared/i18n/interpolate';
import {
  Callout,
  CopyCode,
  FactList,
  EditIcon,
  LabelTagIcon,
  PrinterIcon,
  StageRail,
  StatusCard,
  StatusCardBadge,
  StructuredErrorList,
  type FactRow,
} from '../../../shared/ui';
import { WordBadge } from '@openlinker/ui';
import type { StructuredError } from '../../../shared/types/structured-error.types';
import { LOCKER_TEMPLATE_GABARYT, isLockerTemplate } from '../lib/parcel-templates';
import type { DisplayStatus } from '../api/display-status.types';
import { labelCardKind } from '../lib/label-card-kind';
import { resolveLabelCardState } from '../lib/label-card-state';
import { describeCarrierRefusal } from '../lib/carrier-refusal-reason';
import { readTrackingException } from '../lib/tracking-exception';
import { isOfficeRole } from '../../../shared/types/card-role.types';
import type {
  LabelCardInput,
  LabelCardStage,
  LabelCardState,
} from '../lib/label-card-state.types';

type LabelCardCopy = ReturnType<typeof useMessages<'shipments'>>['labelCard'];

export interface LabelCardFailure {
  /** The carrier's own words; `null` when this role may not see them. */
  readonly carrierMessage: string | null;
  readonly providerCode: string | null;
  /** A reason exists that this role may not see. */
  readonly redacted: boolean;
  /** The fields the carrier refused (#4462); `null`/absent when none or hidden. */
  readonly fieldErrors?: StructuredError[] | null;
}

export interface LabelCardProps {
  variant: 'bench' | 'panel';
  input: LabelCardInput;
  /**
   * The carrier connection chip, rendered by the host: a `ConnectionChip` where it
   * has the connection id, a `PlatformChip` where it has only a name.
   */
  connection?: ReactNode;
  /**
   * Panel: what stands beside the carrier chip in place of the delivery method.
   * A shipping broker sets the real carrier here ("DPD" beside the Furgonetka
   * chip), because the chip alone names the broker and not who delivers.
   */
  carrierDetail?: string | null;
  failure?: LabelCardFailure | null;
  /** Panel: the statuses the API decided for the order and for the parcel on the card. */
  orderStatus?: DisplayStatus | null;
  parcelStatus?: DisplayStatus | null;
  /** Panel: the delivery address line. */
  addressText?: string | null;
  /** A pickup point's own label, e.g. "Paczkomat": the panel's fact row and the bench's meta line. */
  pickupLabel?: string | null;
  /** Panel: the small note after the pickup point id ("operator-selected"). */
  pickupCaption?: string | null;
  /** Panel: facts the host knows and the card does not (cash on delivery). */
  extraFacts?: readonly FactRow[];
  /** Panel: replaces the callout's body when the host knows more (a rider's reason). */
  calloutBody?: string | null;
  /** Panel: when the label failed, already formatted; shown after the failure title. */
  failedAtText?: string | null;
  /** Panel: the accessible name of the tracking link. */
  trackAriaLabel?: string;
  /** Panel: the sales channel's name, spelled in the "chosen by" row ("a delivery rule: Allegro, Paczkomat"). */
  channelName?: string | null;
  /** Panel: when the label was voided, already formatted. */
  cancelledAtText?: string | null;
  /** Panel: pre-formatted handover and delivery instants. */
  handedOverAt?: string | null;
  deliveredAt?: string | null;
  /** Panel: the public tracker URL, when the carrier has one. */
  trackUrl?: string | null;
  /** Bench: the label print was already sent from this bench. */
  printed?: boolean;
  onPrint?: () => void;
  /** Bench: Change size is offered only when this is given. */
  onChangeSize?: () => void;
  changeSizeDisabled?: boolean;
  /** Which wording Change size takes: a size when the carrier offers sizes, dimensions otherwise. */
  changeSizeLabel?: 'size' | 'dimensions';
  /** Bench: an office-only fix-it link, rendered under the state line (off, unmapped, failed). */
  adminLink?: ReactNode;
  /** Panel: the action row (#4325) and the provider details (#4326). */
  actions?: ReactNode;
  details?: ReactNode;
  className?: string;
}

const LABEL_ICON = <LabelTagIcon size={16} />;

function carrierOrFallback(
  name: string | null,
  named: string,
  unnamed: string,
  key: string,
): string {
  return name === null ? unnamed : interpolate(named, { [key]: name });
}

/** The panel callout's words for a stage. */
function calloutText(
  state: LabelCardState,
  input: LabelCardInput,
  copy: LabelCardCopy['callout'],
  channelName: string | null,
  cancelledAtText: string | null,
  handedOver: boolean,
): { title?: string; body?: string } {
  const carrier = input.carrierName;
  switch (state.stage) {
    case 'none':
      return { body: copy.none };
    case 'pending':
      return { body: copy.pending };
    case 'buying':
      return {
        body: carrierOrFallback(carrier, copy.buying, copy.buyingNoCarrier, 'carrier'),
      };
    case 'cancelled': {
      const base =
        cancelledAtText === null ? copy.cancelled : interpolate(copy.cancelledAt, { at: cancelledAtText });
      // No marketplace API withdraws a tracking number once it was sent (#4517), so say where it still shows.
      if (!handedOver || input.trackingNumber === null) return { body: base };
      const left = channelName === null
        ? interpolate(copy.cancelledChannelKeepsNoName, { tracking: input.trackingNumber })
        : interpolate(copy.cancelledChannelKeeps, { tracking: input.trackingNumber, channel: channelName });
      return { body: `${base} ${left}` };
    }
    case 'doubt':
      return { title: copy.doubtTitle, body: copy.doubt };
    case 'shop':
      return { body: carrierOrFallback(carrier, copy.shop, copy.shopNoName, 'shop') };
    case 'outside':
      return { body: copy.outside };
    case 'off':
      return {
        title: carrierOrFallback(carrier, copy.offTitle, copy.offTitleNoName, 'carrier'),
        body: copy.off,
      };
    case 'unmapped':
      return {
        title: copy.unmappedTitle,
        body:
          input.methodLabel === null
            ? copy.unmappedNoMethod
            : channelName === null
              ? interpolate(copy.unmapped, { method: input.methodLabel })
              : interpolate(copy.unmappedChannel, { method: input.methodLabel, channel: channelName }),
      };
    case 'unknown':
      return { body: copy.unknown };
    case 'failed':
    case 'generated':
    case 'dispatched':
    case 'inTransit':
    case 'delivered':
      return {};
  }
}

/**
 * A carrier's refusal usually names the field it refused ("receiver.phone <reason>"). When EVERY line of the message
 * does, it reads as a list of field and reason; anything else is shown exactly as the carrier wrote it.
 */
const FIELD_LINE = /^([A-Za-z_][\w[\]]*(?:\.[\w[\]]+)+)[:\s]+(.+)$/;

function CarrierMessage({ message }: { message: string }): ReactElement {
  const parts = message
    .split(/\r?\n|;\s+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  const parsed = parts.map((part) => FIELD_LINE.exec(part));
  if (parts.length === 0 || parsed.some((match) => match === null)) return <>{message}</>;
  return (
    <ul className="callout__list">
      {parsed.map((match, index) => (
        <li key={index}>
          <code>{match?.[1]}</code> {match?.[2]}
        </li>
      ))}
    </ul>
  );
}

function chip(props: LabelCardProps): ReactNode {
  return props.connection ?? null;
}

function PanelBody(props: LabelCardProps & { state: LabelCardState; copy: LabelCardCopy }): ReactElement {
  const { state, copy, input } = props;
  const rows: FactRow[] = [];
  const { facts } = state;
  const exception = readTrackingException(props.failure?.providerCode);
  // A parcel sent back or not delivered is not a label the carrier refused (#4517):
  // it went the whole way, so its number and its place on the rail stay.
  const failedAfterTransit = state.stage === 'failed' ? exception : null;

  // The order page states what the buyer chose; which connection buys the label,
  // and why, sits under "More details" (operators rarely need it to act).
  const more: FactRow[] = [];
  if (facts.carrier === 'unassigned') {
    rows.push({
      key: 'carrier',
      label: copy.facts.carrier,
      value: <span className="status-card__nochip">{copy.facts.notAssigned}</span>,
    });
  } else {
    if (input.methodLabel !== null) {
      rows.push({ key: 'delivery', label: copy.facts.delivery, value: input.methodLabel });
    }
    // A broker names the carrier that really delivers ("DPD" through Furgonetka).
    if (props.carrierDetail != null) {
      rows.push({ key: 'carrier', label: copy.facts.carrier, value: props.carrierDetail });
    }
    const through = chip(props);
    if (through !== null) {
      if (input.methodLabel === null && props.carrierDetail == null) {
        rows.push({ key: 'carrier', label: copy.facts.carrier, value: <span className="fact-list__row">{through}</span> });
      } else {
        more.push({ key: 'through', label: copy.facts.shippedThrough, value: <span className="fact-list__row">{through}</span> });
      }
    }
  }
  rows.push(
    facts.destination === 'pickup'
      ? {
          key: 'destination',
          label: props.pickupLabel ?? copy.facts.pickupPoint,
          value: (
            <span className="fact-list__row">
              <code>{input.pickupPoint}</code>
              <span className="fact-list__sub">{props.pickupCaption ?? copy.facts.chosenByBuyer}</span>
            </span>
          ),
        }
      : {
          key: 'destination',
          label: copy.facts.address,
          value: props.addressText ?? copy.facts.addressUnknown,
          muted: props.addressText == null,
        },
  );
  const parcel = input.parcel;
  if (facts.parcel && parcel !== null) {
    const dims =
      parcel.lengthMm !== null && parcel.widthMm !== null && parcel.heightMm !== null
        ? `${parcel.template === null ? '' : ' · '}${Math.round(parcel.lengthMm / 10)} × ${Math.round(parcel.widthMm / 10)} × ${Math.round(parcel.heightMm / 10)} cm`
        : '';
    rows.push({
      key: 'parcel',
      label: copy.facts.parcel,
      value: (
        <>
          {parcel.template === null ? null : (
            <>
              {copy.facts.size} <b>{isLockerTemplate(parcel.template) ? LOCKER_TEMPLATE_GABARYT[parcel.template] : parcel.template}</b>
            </>
          )}
          {dims}
        </>
      ),
    });
  }
  rows.push({
    key: 'tracking',
    label: copy.facts.tracking,
    value:
      (facts.tracking === 'value' || failedAfterTransit !== null) && input.trackingNumber !== null ? (
        <span className="fact-list__row">
          <CopyCode text={input.trackingNumber} />
          {props.trackUrl == null ? null : (
            <a
              className="status-card__link"
              href={props.trackUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={props.trackAriaLabel}
            >
              {copy.facts.track}
            </a>
          )}
        </span>
      ) : facts.tracking === 'value' ? (
        // The label exists but the carrier has not minted its number yet (InPost ShipX does it later).
        copy.facts.trackingNotYet
      ) : facts.tracking === 'shop-provides' ? (
        copy.facts.trackingShop
      ) : facts.tracking === 'after-label' ? (
        copy.facts.trackingAfterLabel
      ) : (
        '—'
      ),
    muted: facts.tracking !== 'value' || input.trackingNumber === null,
  });
  if (props.extraFacts !== undefined) rows.push(...props.extraFacts);
  if (facts.handedOver !== null) {
    rows.push({
      key: 'handed',
      label: facts.handedOver === 'delivered' ? copy.facts.delivered : copy.facts.handedOver,
      value: (facts.handedOver === 'delivered' ? props.deliveredAt : props.handedOverAt) ?? '—',
    });
  }
  if (facts.chosenBy !== null) {
    more.push({
      key: 'chosenBy',
      label: copy.facts.chosenBy,
      // No method name means the bare phrase: never a placeholder dash.
      value:
        input.methodLabel === null
          ? facts.chosenBy === 'rule'
            ? copy.facts.chosenByRuleBare
            : copy.facts.chosenByDefaultBare
          : facts.chosenBy === 'rule' && props.channelName != null
            ? interpolate(copy.facts.chosenByRuleChannel, {
                channel: props.channelName,
                method: input.methodLabel,
              })
            : interpolate(
                facts.chosenBy === 'rule' ? copy.facts.chosenByRule : copy.facts.chosenByDefault,
                { method: input.methodLabel },
              ),
      muted: true,
    });
  }

  const railLabels: Record<string, string> = {
    created: copy.rail.created,
    labelled: copy.rail.labelled,
    handedOver: copy.rail.handedOver,
    inTransit: copy.rail.inTransit,
    delivered: copy.rail.delivered,
  };
  const rail = state.rail;
  const callout = state.callout;
  const text = calloutText(
    state,
    input,
    copy.callout,
    props.channelName ?? null,
    props.cancelledAtText ?? null,
    (props.handedOverAt ?? null) !== null,
  );
  const failure = props.failure ?? null;
  const panelRefusal = describeCarrierRefusal(failure?.providerCode, input.pickupPoint, copy.refusal, failure?.carrierMessage);

  return (
    <>
      {rail === null ? null : (
        <StageRail
          ariaLabel={copy.rail.label}
          steps={rail.steps.map((step) => ({ key: step, label: railLabels[step] ?? step }))}
          at={failedAfterTransit === null ? rail.at : rail.steps.indexOf('delivered')}
          stop={
            rail.stop === null
              ? undefined
              : {
                  tone: rail.stop.tone,
                  label:
                    failedAfterTransit === 'returned'
                      ? copy.badge.returned
                      : failedAfterTransit === 'delivery-problem'
                        ? copy.badge.undelivered
                        : copy.rail[rail.stop.key],
                }
          }
        />
      )}
      <FactList rows={rows} />
      {more.length === 0 ? null : (
        <details className="status-card__more" data-testid="label-card-more">
          <summary>{copy.facts.moreDetails}</summary>
          <FactList rows={more} />
        </details>
      )}
      {state.stage === 'inTransit' && exception === 'delivery-problem' ? (
        <Callout tone="warn" title={copy.callout.deliveryProblemTitle}>
          {copy.callout.deliveryProblemBody}
        </Callout>
      ) : null}
      {callout === null ? null : failedAfterTransit !== null ? (
        <Callout
          tone={callout.tone}
          title={failedAfterTransit === 'returned' ? copy.callout.returnedTitle : copy.callout.undeliveredTitle}
        >
          {failedAfterTransit === 'returned' ? copy.callout.returnedBody : copy.callout.undeliveredBody}
        </Callout>
      ) : state.stage === 'failed' ? (
        <Callout
          tone={callout.tone}
          title={
            (() => {
              const title = props.parcelStatus?.reason === 'label-in-doubt' ? copy.callout.failedTitleUnsure : panelRefusal?.own === true ? copy.callout.failedTitleOwn : copy.callout.failedTitle;
              return props.failedAtText == null ? title : `${title} · ${props.failedAtText}`;
            })()
          }
        >
          {!callout.detailVisible ? (
            copy.callout.failedHidden
          ) : panelRefusal !== null ? (
            <>
              <p className="status-card__reason">{panelRefusal.reason}</p>
              {isOfficeRole(input.role) ? <p>{panelRefusal.fix}</p> : null}
              {(failure?.carrierMessage != null && failure.carrierMessage.trim() !== '') || failure?.providerCode ? (
                <details className="status-card__raw">
                  <summary>{panelRefusal.own ? copy.refusal.technical : copy.refusal.carrierSaid}</summary>
                  {failure?.carrierMessage != null && failure.carrierMessage.trim() !== '' && failure.carrierMessage.trim() !== panelRefusal.reason.replace(/\.$/, '') ? (
                    <CarrierMessage message={failure.carrierMessage} />
                  ) : null}
                  {failure?.providerCode ? <p><code>{failure.providerCode}</code></p> : null}
                </details>
              ) : null}
            </>
          ) : failure?.carrierMessage != null && failure.carrierMessage.trim() !== '' ? (
            <CarrierMessage message={failure.carrierMessage} />
          ) : (
            copy.callout.failedNoText
          )}
          {callout.detailVisible ? <StructuredErrorList errors={failure?.fieldErrors} /> : null}
          {callout.detailVisible && panelRefusal === null && failure?.providerCode ? (
            <span className="callout__ref">
              <code>{failure.providerCode}</code>
            </span>
          ) : null}
        </Callout>
      ) : (
        <Callout tone={callout.tone} title={text.title} spinner={callout.spinner}>
          {props.calloutBody ?? text.body}
        </Callout>
      )}
      {props.actions}
      {props.details}
    </>
  );
}

function BenchStateLine(props: { tone: 'ok' | 'off' | 'warn' | 'err'; spin?: boolean; children: ReactNode }): ReactElement {
  return (
    <p className={props.tone === 'err' ? 'status-card__state status-card__state--bad' : 'status-card__state'}>
      {props.spin ? <span className="callout__spinner" aria-hidden="true" /> : <i className={`status-card__dot status-card__dot--${props.tone}`} aria-hidden="true" />}
      {props.children}
    </p>
  );
}

function BenchBody(props: LabelCardProps & { state: LabelCardState; copy: LabelCardCopy }): ReactElement {
  const { state, copy, input } = props;
  const b = copy.bench;
  const stage: LabelCardStage = state.stage;
  const carrier = input.carrierName;
  const failure = props.failure ?? null;

  const meta = ((): ReactNode => {
    if (stage === 'shop') {
      return interpolate(carrier === null ? b.metaShopNoName : b.metaShop, {
        method: input.methodLabel ?? '',
        shop: carrier ?? '',
      });
    }
    if (stage === 'unmapped') return interpolate(b.metaUnmapped, { method: input.methodLabel ?? '' });
    const parts: ReactNode[] = [];
    // The mockup names the point where there is one ("Paczkomat KRA01M"), in place of the method.
    if (input.pickupPoint !== null) {
      const word = props.pickupLabel ?? input.methodLabel;
      parts.push(
        <span key="point">
          {word === null ? null : `${word} `}
          <code>{input.pickupPoint}</code>
        </span>,
      );
    } else if (input.methodLabel !== null) parts.push(input.methodLabel);
    if (input.fromRule) parts.push(b.metaChosenByRule);
    if (input.parcel?.template != null) parts.push(interpolate(b.metaSize, {
          size: isLockerTemplate(input.parcel.template)
            ? LOCKER_TEMPLATE_GABARYT[input.parcel.template]
            : input.parcel.template,
        }));
    return parts.length === 0
      ? null
      : parts.map((part, index) => (
          <span key={index}>
            {index === 0 ? null : ' · '}
            {part}
          </span>
        ));
  })();

  const office = isOfficeRole(input.role);
  const refusal = describeCarrierRefusal(failure?.providerCode, input.pickupPoint, copy.refusal, failure?.carrierMessage);
  const carrierText =
    failure?.carrierMessage != null && failure.carrierMessage.trim() !== '' ? failure.carrierMessage : null;

  const failedLines = (): ReactNode => {
    const hidden = failure?.redacted === true && failure.carrierMessage === null;
    if (refusal !== null) {
      // A known code says it plainly; the carrier's own words stay one click away, never the headline.
      return (
        <>
          <p className="status-card__fine status-card__reason">
            {office ? `${refusal.reason} ${refusal.fix}` : refusal.reason}
          </p>
          {carrierText === null ? null : (
            <details className="status-card__raw">
              <summary>{copy.refusal.carrierSaid}</summary>
              <p>{carrierText}</p>
            </details>
          )}
          {office ? null : <p className="status-card__fine">{b.failedFine}</p>}
        </>
      );
    }
    return (
      <>
        <p className="status-card__fine">
          {failure?.carrierMessage != null && failure.carrierMessage.trim() !== ''
            ? interpolate(b.failedQuote, { message: failure.carrierMessage })
            : failure?.providerCode
              ? interpolate(b.failedCode, { code: failure.providerCode })
              : hidden
                ? b.failedHidden
                : b.failedUnknown}
        </p>
        <p className="status-card__fine">{b.failedFine}</p>
      </>
    );
  };

  let body: ReactNode = null;
  switch (stage) {
    case 'none':
      body = <BenchStateLine tone="off">{b.none}</BenchStateLine>;
      break;
    case 'pending':
    case 'buying':
      body =
        stage === 'buying' || input.pendingPhase === 'purchasing' ? (
          <BenchStateLine tone="off" spin>
            {carrierOrFallback(carrier, b.pendingPurchasing, b.pendingPurchasingNoCarrier, 'carrier')}
          </BenchStateLine>
        ) : (
          <BenchStateLine tone="off">{b.pendingAwaiting}</BenchStateLine>
        );
      break;
    case 'off':
      body = (
        <>
          <BenchStateLine tone="warn">
            {carrierOrFallback(carrier, b.offState, b.offStateNoName, 'carrier')}
          </BenchStateLine>
          <p className="status-card__fine">{b.offFine}</p>
          {props.adminLink}
        </>
      );
      break;
    case 'shop':
      body = (
        <BenchStateLine tone="off">
          {carrierOrFallback(carrier, b.shopState, b.shopStateNoName, 'shop')}
        </BenchStateLine>
      );
      break;
    case 'unmapped':
      body = (
        <>
          <BenchStateLine tone="warn">{b.unmappedState}</BenchStateLine>
          <p className="status-card__fine">{b.unmappedFine}</p>
          {props.adminLink}
        </>
      );
      break;
    case 'generated':
    case 'dispatched':
    case 'inTransit':
    case 'delivered':
      body = (
        <>
          <BenchStateLine tone="ok">
            {input.trackingNumber === null ? (
              // A carrier may mint the tracking number after the label (InPost ShipX does): say so
              // rather than leave the dot alone, and never show its own shipment id in its place.
              <span>{b.readyNoTracking}</span>
            ) : (
              <code>{input.trackingNumber}</code>
            )}
            <span className="status-card__right">
              {props.printed === true ? (
                <span>
                  {b.printed}{' '}
                  <button type="button" className="status-card__link" onClick={props.onPrint}>
                    {b.printAgain}
                  </button>
                </span>
              ) : (
                <button type="button" className="status-card__link" onClick={props.onPrint}>
                  <PrinterIcon size={14} />
                  {b.print}
                </button>
              )}
            </span>
          </BenchStateLine>
          {state.actions.some((a) => a.id === 'changeSize') && props.onChangeSize !== undefined ? (
            <button
              type="button"
              className="status-card__link"
              disabled={props.changeSizeDisabled}
              onClick={props.onChangeSize}
            >
              <EditIcon size={14} />
              {props.changeSizeLabel === 'dimensions' ? b.changeDimensions : b.changeSize}
            </button>
          ) : null}
        </>
      );
      break;
    case 'failed':
      body = (
        <>
          <BenchStateLine tone={state.failedWhileOpen ? 'off' : 'err'}>
            {state.failedWhileOpen ? b.failedOpen : b.failedClosed}
          </BenchStateLine>
          {failedLines()}
          {props.adminLink}
        </>
      );
      break;
    case 'cancelled':
    case 'doubt':
      // The stage's own slot says what to do about a void label (the mock keeps this card
      // to its meta line), and a void label is never offered for printing.
      body = null;
      break;
    case 'outside':
    case 'unknown':
      body = (
        <>
          <BenchStateLine tone="off">{b.unknownState}</BenchStateLine>
          <p className="status-card__fine">{b.unknownFine}</p>
        </>
      );
      break;
  }

  return (
    <>
      {meta === null ? null : <p className="status-card__meta">{meta}</p>}
      {body}
    </>
  );
}

export function LabelCard(props: LabelCardProps): ReactElement {
  const messages = useMessages('shipments');
  const copy = messages.labelCard;
  const state = resolveLabelCardState(props.input);

  if (props.variant === 'bench') {
    return (
      <StatusCard
        variant="compact"
        icon={LABEL_ICON}
        title={copy.bench.title}
        aside={
          chip(props) ??
          (state.stage === 'unmapped' ? (
            <span className="status-card__nochip">{copy.bench.noCarrierChip}</span>
          ) : null)
        }
        className={props.className}
        data-testid="label-card-bench"
      >
        <BenchBody {...props} state={state} copy={copy} />
      </StatusCard>
    );
  }
  const kind = labelCardKind(state.stage, props.orderStatus, props.parcelStatus);
  const kinds = messages.displayStatus.kinds;
  return (
    <StatusCard
      variant="panel"
      icon={LABEL_ICON}
      title={copy.title}
      aside={
        state.badgeTone === null ? (
          kind === null ? undefined : <WordBadge kind={kind} label={kinds[kind]} />
        ) : (
          <StatusCardBadge tone={state.badgeTone}>
            {(copy.badge as Partial<Record<LabelCardStage, string>>)[state.stage]}
          </StatusCardBadge>
        )
      }
      className={props.className}
      data-testid="label-card-panel"
    >
      <PanelBody {...props} state={state} copy={copy} />
    </StatusCard>
  );
}
