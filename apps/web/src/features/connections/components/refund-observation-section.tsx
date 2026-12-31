/**
 * RefundObservationSection (#4767)
 *
 * One checkbox behind `config.refundObservation`: should OpenLinker read
 * refunds made in the channel's own panel and record them on the order? Shown
 * only for an order source whose adapter can read refunds (the API reports
 * `refundObservationDefault` as a boolean, never `null`, for those).
 *
 * The checkbox starts from the connection's own choice, else the default the
 * API reported. Changing it writes an explicit `true` or `false`, so the choice
 * stays when the default changes later.
 *
 * Follows the `FulfilmentOwnershipSection` ordering rule: `form.setValue` FIRST,
 * then the host's whole-object serializer, which reads the form state.
 *
 * @module features/connections/components
 */
import type { ReactElement } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { useMessages } from '../../../shared/i18n';
import { effectiveRefundObservation } from '../lib/refund-observation';
import type { EditConnectionFormValues } from './edit-connection.schema';

export interface RefundObservationSectionProps {
  form: UseFormReturn<EditConnectionFormValues>;
  /** What the connection gets when it makes no choice (`Connection.refundObservationDefault`). */
  defaultOn: boolean;
  /** When false, raw JSON is unparseable - the checkbox is disabled (divergence gate). */
  configIsParseable: boolean;
  /** Host whole-object serializer; called AFTER setValue. */
  syncRefundObservationToJson: () => void;
}

export function RefundObservationSection({
  form,
  defaultOn,
  configIsParseable,
  syncRefundObservationToJson,
}: RefundObservationSectionProps): ReactElement {
  const copy = useMessages('connections').refundObservationSection;
  const checked = effectiveRefundObservation(form.watch('refundObservation'), defaultOn);

  const handleChange = (next: boolean): void => {
    form.setValue('refundObservation', next, { shouldDirty: true });
    syncRefundObservationToJson();
  };

  return (
    <section className="rate-limit-section" data-testid="refund-observation-section">
      <h3 className="rate-limit-section__title">{copy.heading}</h3>
      <p className="muted-text">{copy.description}</p>
      <label className="rate-limit-section__toggle">
        <input
          type="checkbox"
          checked={checked}
          disabled={!configIsParseable}
          data-testid="refund-observation-checkbox"
          onChange={(event) => handleChange(event.target.checked)}
        />
        <span>{copy.toggle}</span>
      </label>
      <p className="rate-limit-section__help">{copy.cost}</p>
      <p className="rate-limit-section__help" data-testid="refund-observation-default">
        {defaultOn ? copy.defaultOn : copy.defaultOff}
      </p>
    </section>
  );
}
