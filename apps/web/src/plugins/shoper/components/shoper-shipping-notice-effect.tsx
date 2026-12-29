/**
 * Shoper shipping-notice effect (#4465)
 *
 * Shoper sets "parcel sent" by itself when it receives a posted parcel. The
 * operator may pick another status instead (`config.defaults.dispatchedStatusId`),
 * applied forward only by the writer. The picker hides behind "Change" because
 * most shops keep Shoper's own status.
 *
 * The list is the shop's own status ids, read through `source/native-order-statuses`.
 * Not `destination/order-statuses`: on a Shoper paired with a master catalogue that
 * answers the MASTER's statuses, whose ids often exist in Shoper with another
 * meaning. Not `source/order-statuses` either: that answers neutral keys.
 *
 * @module plugins/shoper/components
 */
import { useState, type ReactElement } from 'react';
import { Button, Select } from '@openlinker/ui';
import { useMappingOptions } from '../../../features/mappings';
import { interpolate } from '../../../shared/i18n';
import type { ShippingNoticeEffectProps } from '../../../shared/plugins';
import { useShoperMessages } from '../messages';

const STATUS_KEYS = new Set(['nativeOrderStatuses'] as const);
const FIELD = 'shoperDispatchedStatusId';

export function ShoperShippingNoticeEffect({
  connection,
  form,
  configIsParseable,
  syncStructuredToJson,
  EffectLine,
}: ShippingNoticeEffectProps): ReactElement {
  const copy = useShoperMessages().shoperShippingNoticeEffect;
  const [editing, setEditing] = useState(false);
  const { options, isLoading, errors } = useMappingOptions(connection.id, STATUS_KEYS);
  const statuses = options.nativeOrderStatuses;
  const value = form.watch(FIELD) ?? '';
  const stored = value !== '' && !statuses.some((s) => s.value === value);
  const label =
    value === ''
      ? copy.defaultStatus
      : (statuses.find((s) => s.value === value)?.label ?? interpolate(copy.storedId, { id: value }));

  if (!editing) {
    return (
      <EffectLine
        effect={interpolate(copy.status, { status: label })}
        action={
          <Button tone="ghost" type="button" onClick={() => setEditing(true)} disabled={!configIsParseable}>
            {copy.change}
          </Button>
        }
      />
    );
  }

  const id = `shoper-dispatched-status-${connection.id}`;
  return (
    <>
      <label htmlFor={id} className="shipping-notice-moment__status-label">
        {copy.pickLabel}
      </label>
      <Select
        id={id}
        value={value}
        disabled={!configIsParseable || isLoading}
        aria-busy={isLoading}
        onChange={(event) => syncStructuredToJson(FIELD, event.target.value)}
      >
        <option value="">{copy.defaultStatus}</option>
        {stored ? <option value={value}>{interpolate(copy.storedId, { id: value })}</option> : null}
        {statuses.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </Select>
      {errors.nativeOrderStatuses ? <span className="payment-writeback-section__hint">{copy.failed}</span> : null}
      <span className="payment-writeback-section__hint">{copy.forwardOnly}</span>
    </>
  );
}
