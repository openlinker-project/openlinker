/**
 * ShippingNoticeTimingSection (#4465)
 *
 * "Shipping notice" on a sales channel connection: WHEN this channel gets the
 * tracking number. Two moments in parcel order, drawn on the same stages the
 * order page shows. "Mark dispatched" is not a third option because it always
 * sends at once. The last line says what the channel does with the number; the
 * channel's plugin owns that wording (`shippingNoticeEffect`), so this section
 * never branches on `platformType`.
 *
 * A channel that finds the parcel by itself (`parcelLink`, #4692) gets no number,
 * so there is no moment to choose. Only the plugin's line is shown.
 *
 * Follows the `FulfilmentOwnershipSection` ordering rule: `form.setValue`
 * FIRST, then the host's serializer, which reads the form state.
 *
 * @module features/connections/components
 */
import { useMemo, type ReactElement, type ReactNode } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { StageRail } from '@openlinker/ui';

import { interpolate, useMessages } from '../../../shared/i18n';
import { usePlatform } from '../../../shared/plugins';
import type { Connection } from '../api/connections.types';
import { TrackingNoticeMomentValues, type TrackingNoticeMoment } from '../lib/shipping-notice-moment';
import type { EditConnectionFormValues } from './edit-connection.schema';

const STAGE_KEYS = ['created', 'label', 'handover', 'transit', 'delivered'] as const;

/** Where on the rail each moment sits. */
const MOMENT_STAGE = { 'on-label': 1, 'on-handover': 2 } as const satisfies Record<TrackingNoticeMoment, number>;

export interface ShippingNoticeTimingSectionProps {
  connection: Connection;
  form: UseFormReturn<EditConnectionFormValues>;
  /** When false, raw JSON is unparseable - the controls are disabled (divergence gate). */
  configIsParseable: boolean;
  /** The connection also buys labels (a marketplace with its own delivery). */
  alsoCarrier: boolean;
  /** Host serializer for `trackingNoticeMoment`; called AFTER setValue. */
  syncTrackingNoticeMomentToJson: () => void;
  /** Host serializer for a plugin field, handed to a component `shippingNoticeEffect`. */
  syncStructuredToJson: (field: string, value: string) => void;
}

export function ShippingNoticeTimingSection({
  connection,
  form,
  configIsParseable,
  alsoCarrier,
  syncTrackingNoticeMomentToJson,
  syncStructuredToJson,
}: ShippingNoticeTimingSectionProps): ReactElement {
  const copy = useMessages('connections').shippingNoticeSection;
  const platform = usePlatform(connection.platformType);
  const channel = platform?.shortLabel ?? platform?.displayName ?? connection.name;
  const moment = form.watch('trackingNoticeMoment') ?? 'on-handover';
  const at = MOMENT_STAGE[moment];
  const steps = STAGE_KEYS.map((key) => ({ key, label: copy.stages[key] }));

  const choose = (next: TrackingNoticeMoment): void => {
    form.setValue('trackingNoticeMoment', next, { shouldDirty: true });
    syncTrackingNoticeMomentToJson();
  };

  // Memoised so a plugin's effect component does not see a new component type on every render.
  const lead = interpolate(copy.effectLead, { channel });
  const EffectLine = useMemo(
    () =>
      function ShippingNoticeEffectLine({ effect, action }: { effect: ReactNode; action?: ReactNode }): ReactElement {
        return (
          <p className="shipping-notice-moment__status-line">
            <span>
              {lead} <b>{effect}</b>
            </span>
            {action}
          </p>
        );
      },
    [lead],
  );

  const Effect = platform?.shippingNoticeEffect;

  if (platform?.parcelLink && typeof Effect === 'string') {
    return (
      <section className="rate-limit-section payment-writeback-section" data-testid="shipping-notice-timing-section">
        <h3 className="rate-limit-section__title">{interpolate(copy.title, { channel })}</h3>
        <p className="muted-text">{Effect}</p>
      </section>
    );
  }

  return (
    <section className="rate-limit-section payment-writeback-section" data-testid="shipping-notice-timing-section">
      <h3 className="rate-limit-section__title">{interpolate(copy.title, { channel })}</h3>
      <p className="muted-text">{copy.allCarriers}</p>

      <div className="shipping-notice-moment__rail">
        <StageRail steps={steps} at={at} ariaLabel={copy.stagesAria} />
        <p className="shipping-notice-moment__pin">
          {interpolate(copy.pin, { channel, stage: steps[at].label })}
        </p>
      </div>

      <fieldset className="payment-writeback-section__options" disabled={!configIsParseable}>
        <legend className="sr-only">{copy.legend}</legend>
        {TrackingNoticeMomentValues.map((value) => (
          <label
            key={value}
            className={`payment-writeback-section__option${moment === value ? ' payment-writeback-section__option--on' : ''}`}
          >
            <input
              type="radio"
              name={`shipping-notice-moment-${connection.id}`}
              value={value}
              checked={moment === value}
              onChange={() => choose(value)}
            />
            <span className="payment-writeback-section__body">
              <span className="payment-writeback-section__title">
                {copy.moments[value].title}{' '}
                {value === 'on-handover' ? (
                  <span className="payment-writeback-section__rec">{copy.defaultTag}</span>
                ) : null}
              </span>
              <span className="payment-writeback-section__hint">{copy.moments[value].hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="shipping-notice-moment__example">
        {interpolate(copy.example, { example: copy.moments[moment].example })}
      </p>

      <div className="shipping-notice-moment__status">
        {typeof Effect === 'function' ? (
          <Effect
            connection={connection}
            form={form}
            configIsParseable={configIsParseable}
            syncStructuredToJson={syncStructuredToJson}
            EffectLine={EffectLine}
          />
        ) : (
          <EffectLine effect={Effect ?? copy.effectDefault} />
        )}
      </div>
      {alsoCarrier ? (
        <p className="payment-writeback-section__hint shipping-notice-moment__carrier">{copy.alsoCarrier}</p>
      ) : null}
    </section>
  );
}
