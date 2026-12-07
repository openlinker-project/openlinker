/**
 * Shoper Order Defaults Section (#3702)
 *
 * Structured-config inputs for the three ids Shoper requires to create an
 * order: delivery method, payment method and status. They are fallbacks - a
 * mapping (Mappings page) wins for delivery and status - but payment has no
 * mapping, so `paymentId` is the only source and a shop receiving orders cannot
 * work without it. Below them, the three optional ids the lifecycle writeback
 * uses (parcel delivery method, cancelled and in-progress status); each has a
 * fallback the adapter picks itself, so leaving them unset is fine.
 *
 * Each list is read live from the shop (`destination/carriers`,
 * `destination/payment-methods`, `destination/order-statuses`), so the operator
 * picks a NAME and never has to look up a number in Shoper's admin. The lists
 * need an enabled `OrderProcessorManager`; without it the section says so
 * instead of rendering controls that would only error.
 *
 * Every control is disabled while the raw JSON is unparseable, because the host
 * serializer early-returns in that state and an enabled control would silently
 * discard the edit. The group sits in a fold with a set-count summary; every
 * state that locks the controls (loading, a failed list, unparseable JSON) is
 * named above the fields with what to do, and a lock opens the fold (#4451).
 *
 * @module plugins/shoper/components
 */
import { useEffect, useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import { Fold } from '../../../shared/ui/fold';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { FormField } from '../../../shared/ui/form-field';
import { Select } from '../../../shared/ui/select';
import { useMappingOptions } from '../../../features/mappings';
import type { MappingOption } from '../../../features/mappings';
import type { StructuredConfigSectionProps } from '../../../shared/plugins';
import { interpolate } from '../../../shared/i18n';
import { useShoperMessages } from '../messages';
import { SHOPER_DEFAULT_FIELDS } from '../shoper-connection-config';

type MappingBundle = ReturnType<typeof useMappingOptions>['options'];

/**
 * The hook's bundle keys carry the name of the platform each list was first
 * built for; the underlying endpoints are platform-neutral
 * (`destination/<kind>`), which is why a Shoper connection can use them.
 */
const BUNDLE_KEY_BY_FIELD = {
  shoperShippingId: 'prestashopCarriers',
  shoperPaymentId: 'prestashopPaymentModules',
  shoperStatusId: 'prestashopOrderStatuses',
  shoperParcelShippingId: 'prestashopCarriers',
  shoperCancelledStatusId: 'prestashopOrderStatuses',
  shoperInProgressStatusId: 'prestashopOrderStatuses',
} as const satisfies Record<
  (typeof SHOPER_DEFAULT_FIELDS)[number]['field'],
  keyof MappingBundle
>;

const ENABLED_KEYS: ReadonlySet<keyof MappingBundle> = new Set(Object.values(BUNDLE_KEY_BY_FIELD));

const NEW_ORDER_FIELDS = new Set(['shoperShippingId', 'shoperPaymentId', 'shoperStatusId']);

export function ShoperOrderDefaultsSection({
  connection,
  form,
  configIsParseable,
  syncStructuredToJson,
}: StructuredConfigSectionProps): ReactElement {
  const sectionCopy = useShoperMessages().shoperOrderDefaultsSection;
  const receivesOrders = connection.enabledCapabilities.includes('OrderProcessorManager');
  const { options, isLoading, errors, refetch } = useMappingOptions(
    receivesOrders ? connection.id : '',
    ENABLED_KEYS,
  );
  const firstError = Object.values(errors).find((error): error is Error => error instanceof Error);
  // A list that failed or a JSON the host cannot parse locks the selects, so
  // the fold must open itself: a locked control behind a closed header is the
  // silent "disabled with no reason" this section exists to avoid (#4451).
  const attention = firstError !== undefined || !configIsParseable;
  const [open, setOpen] = useState(attention);
  useEffect(() => {
    if (attention) setOpen(true);
  }, [attention]);

  if (!receivesOrders) {
    // Not a fault, just a role that is off, so a plain note rather than an alert,
    // with the way to the place where roles are turned on.
    return (
      <div className="shoper-defaults__off">
        <b>{sectionCopy.notReceivingOrders.title}</b>
        <p>{sectionCopy.notReceivingOrders.body}</p>
        <Link className="button button--secondary" to={`/connections/${connection.id}`}>
          {sectionCopy.notReceivingOrders.action}
        </Link>
      </div>
    );
  }

  const values = SHOPER_DEFAULT_FIELDS.map(({ field }) => form.watch(field) ?? '');
  const setCount = values.filter((value) => value !== '').length;
  const summary = attention ? (
    <StatusBadge tone={firstError ? 'error' : 'warning'} compact>
      {sectionCopy.needsAttention}
    </StatusBadge>
  ) : (
    <span>
      {interpolate(sectionCopy.summary, { n: setCount, total: SHOPER_DEFAULT_FIELDS.length })}
    </span>
  );

  let listState: ReactElement;
  if (!configIsParseable) {
    listState = (
      <Alert tone="warning" density="compact" title={sectionCopy.lists.json.title}>
        {sectionCopy.lists.json.body}
      </Alert>
    );
  } else if (isLoading) {
    listState = (
      <p className="shoper-defaults__state" aria-live="polite">
        {sectionCopy.lists.loading}
      </p>
    );
  } else if (firstError) {
    listState = (
      <Alert
        tone="error"
        density="compact"
        title={sectionCopy.lists.failed.title}
        action={
          <Button tone="secondary" type="button" onClick={refetch}>
            {sectionCopy.lists.retry}
          </Button>
        }
      >
        {sectionCopy.lists.failed.body} {describeApiError(firstError, 'shoper')}
      </Alert>
    );
  } else {
    listState = (
      <p className="shoper-defaults__state" aria-live="polite">
        <span>{sectionCopy.lists.loaded}</span>
        <Button tone="ghost" type="button" onClick={refetch}>
          {sectionCopy.lists.refresh}
        </Button>
      </p>
    );
  }

  const renderField = (field: (typeof SHOPER_DEFAULT_FIELDS)[number]['field']): ReactElement => {
    const bundleKey = BUNDLE_KEY_BY_FIELD[field];
    const list: MappingOption[] = options[bundleKey];
    const loadError = errors[bundleKey];
    const value = form.watch(field) ?? '';
    const errorMessage = form.formState.errors[field]?.message;
    const stored = value !== '' && !list.some((option) => option.value === value);
    const copy = sectionCopy.fields[field];
    const locked = isLoading || loadError !== undefined;

    return (
      <FormField
        key={field}
        label={copy.label}
        name={field}
        error={errorMessage}
        description={copy.description}
      >
        {locked ? (
          // Keep the saved value readable while the list cannot be used.
          <Select disabled aria-busy={isLoading}>
            <option>
              {value === ''
                ? sectionCopy.notSet
                : interpolate(sectionCopy.storedId, { id: value })}
            </option>
          </Select>
        ) : (
          <Select
            value={value}
            onChange={(event) => syncStructuredToJson(field, event.target.value)}
            disabled={!configIsParseable}
            invalid={Boolean(errorMessage)}
          >
            <option value="">{sectionCopy.notSet}</option>
            {stored ? (
              <option value={value}>{interpolate(sectionCopy.storedId, { id: value })}</option>
            ) : null}
            {list.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
      </FormField>
    );
  };

  const newOrderFields = SHOPER_DEFAULT_FIELDS.filter(({ field }) => NEW_ORDER_FIELDS.has(field));
  const shippingFields = SHOPER_DEFAULT_FIELDS.filter(({ field }) => !NEW_ORDER_FIELDS.has(field));

  return (
    <Fold
      title={sectionCopy.title}
      description={sectionCopy.description}
      summary={summary}
      open={open}
      onOpenChange={setOpen}
      attention={attention}
    >
      {listState}
      <fieldset className="form-rows">
        <legend>{sectionCopy.groups.newOrders}</legend>
        {newOrderFields.map(({ field }) => renderField(field))}
      </fieldset>
      <fieldset className="form-rows">
        <legend>{sectionCopy.groups.shipping}</legend>
        {shippingFields.map(({ field }) => renderField(field))}
      </fieldset>
    </Fold>
  );
}
