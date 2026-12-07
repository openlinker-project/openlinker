/**
 * Furgonetka Structured Section (#4501)
 *
 * Plugin-owned config inputs on the Furgonetka edit page: company id, the
 * sender address printed on labels, the cash-on-delivery account, the public
 * address tracking webhooks are delivered to, and the connection's default
 * carrier service per delivery method.
 *
 * The two default-service pickers are fed by the connection's own service
 * catalog (#4497), filtered to the services that serve that method. When the
 * catalog cannot be read they fall back to a code field, so an operator can
 * still set the value the label path reads.
 *
 * Credentials are not here: the account is authorized by OAuth, see
 * `FurgonetkaCredentialsPanel`.
 *
 * @module plugins/furgonetka/components
 */
import type { ReactElement } from 'react';
import type { PluginEditConnectionFields, StructuredConfigSectionProps } from '../../../shared/plugins';
import { interpolate } from '../../../shared/i18n';
import { FormField } from '../../../shared/ui/form-field';
import { Input } from '../../../shared/ui/input';
import { Select } from '../../../shared/ui/select';
import { useShippingServicesQuery, type ShippingMethod } from '../../../features/shipments';
import { SENDER_ADDRESS_FORM_FIELDS, SENDER_ADDRESS_PARTS } from '../furgonetka-connection-config';
import { useFurgonetkaMessages } from '../messages';

type FurgonetkaField = keyof PluginEditConnectionFields & `furgonetka${string}`;

export function FurgonetkaStructuredSection({
  connection,
  form,
  configIsParseable,
  syncStructuredToJson,
}: StructuredConfigSectionProps): ReactElement {
  const copy = useFurgonetkaMessages().configForm;
  const errors = form.formState.errors;
  const servicesQuery = useShippingServicesQuery(connection.id);

  function textField(
    field: FurgonetkaField,
    label: string,
    options: { description?: string; mono?: boolean; placeholder?: string } = {},
  ): ReactElement {
    const error = errors[field]?.message;
    return (
      <FormField key={field} label={label} name={field} description={options.description} error={error}>
        <Input
          className={options.mono ? 'mono-text' : undefined}
          value={form.watch(field) ?? ''}
          onChange={(event) => syncStructuredToJson(field, event.target.value)}
          placeholder={options.placeholder}
          disabled={!configIsParseable}
          invalid={Boolean(error)}
        />
      </FormField>
    );
  }

  function serviceField(field: FurgonetkaField, label: string, method: ShippingMethod): ReactElement {
    const services = servicesQuery.data;
    if (services === undefined) {
      // Loading keeps the stored code visible; a failed read lets the operator type it.
      return textField(field, label, {
        mono: true,
        description: servicesQuery.isError ? copy.defaultServices.catalogFailed : copy.defaultServices.description,
      });
    }
    const value = form.watch(field) ?? '';
    const options = services.filter((service) => service.methods.includes(method));
    const stale = value !== '' && !options.some((service) => service.id === value);
    return (
      <FormField key={field} label={label} name={field} description={copy.defaultServices.description}>
        <Select
          value={value}
          onChange={(event) => syncStructuredToJson(field, event.target.value)}
          disabled={!configIsParseable}
        >
          <option value="">{copy.defaultServices.none}</option>
          {options.map((service) => (
            <option key={service.id} value={service.id}>
              {service.name}
            </option>
          ))}
          {stale ? (
            <option value={value}>{interpolate(copy.defaultServices.unavailable, { id: value })}</option>
          ) : null}
        </Select>
      </FormField>
    );
  }

  return (
    <>
      {textField('furgonetkaCompanyId', copy.companyId.label, {
        description: copy.companyId.description,
        mono: true,
      })}

      <FormField
        label={copy.callbackUrl.label}
        name="openlinkerCallbackBaseUrl"
        description={copy.callbackUrl.description}
        error={errors.openlinkerCallbackBaseUrl?.message}
      >
        <Input
          value={form.watch('openlinkerCallbackBaseUrl') ?? ''}
          onChange={(event) => syncStructuredToJson('openlinkerCallbackBaseUrl', event.target.value)}
          disabled={!configIsParseable}
          invalid={Boolean(errors.openlinkerCallbackBaseUrl)}
        />
      </FormField>

      <fieldset className="setting-card" disabled={!configIsParseable}>
        <legend className="setting-card__legend">{copy.sender.title}</legend>
        <p className="form-field__description">{copy.sender.description}</p>
        {SENDER_ADDRESS_PARTS.map((part) =>
          textField(SENDER_ADDRESS_FORM_FIELDS[part], copy.sender[part], {
            mono: part === 'postcode' || part === 'countryCode' || part === 'phone',
          }),
        )}
      </fieldset>

      {textField('furgonetkaCodIban', copy.codIban.label, {
        description: copy.codIban.description,
        mono: true,
      })}

      <fieldset className="setting-card" disabled={!configIsParseable}>
        <legend className="setting-card__legend">{copy.defaultServices.title}</legend>
        {serviceField('furgonetkaDefaultCourierService', copy.defaultServices.courier, 'kurier')}
        {serviceField('furgonetkaDefaultPickupService', copy.defaultServices.pickup, 'pickup')}
      </fieldset>
    </>
  );
}
