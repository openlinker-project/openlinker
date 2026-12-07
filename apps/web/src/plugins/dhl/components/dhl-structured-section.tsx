/**
 * DHL Parcel Structured Section
 *
 * The DHL settings on the edit-connection page: environment, customer
 * number, default label format and the sender address. Every input syncs one
 * flat field through the host's `syncStructuredToJson`; the plugin's
 * `dhlConnectionConfig.applyToConfig` maps it onto the real config key
 * (`environment`, `accountNumber`, `labelType`, `senderAddress.*`).
 *
 * Credentials live in `DhlCredentialsPanel`; the connection test is the
 * generic Test button on the connection page.
 *
 * @module plugins/dhl/components
 */
import type { ReactElement } from 'react';
import type { StructuredConfigSectionProps } from '../../../shared/plugins';
import { FormField } from '../../../shared/ui/form-field';
import { Input } from '../../../shared/ui/input';
import { Select } from '../../../shared/ui/select';
import { dhlSenderFormField } from '../dhl-connection-config';
import { DHL_LABEL_TYPE_VALUES, DHL_SENDER_FIELDS } from '../dhl-setup.schema';
import { useDhlMessages } from '../messages';

const SENDER_PLACEHOLDERS: Partial<Record<(typeof DHL_SENDER_FIELDS)[number]['suffix'], string>> = {
  HouseNumber: '1',
  PostalCode: '00-001',
  Phone: '+48111222333',
};

export function DhlStructuredSection({
  form,
  configIsParseable,
  syncStructuredToJson,
}: StructuredConfigSectionProps): ReactElement {
  const messages = useDhlMessages();
  const copy = messages.dhlSetupForm;
  const settings = messages.dhlConnectionConfig;
  const errors = form.formState.errors;
  const environment = form.watch('dhlEnvironment') ?? '';

  return (
    <>
      <FormField
        label={copy.fields.environment.label}
        name="dhlEnvironment"
        error={errors.dhlEnvironment?.message}
      >
        <Select
          value={environment}
          onChange={(event) => syncStructuredToJson('dhlEnvironment', event.target.value)}
          disabled={!configIsParseable}
          invalid={Boolean(errors.dhlEnvironment)}
        >
          {environment === '' ? <option value="">{settings.environmentUnset}</option> : null}
          <option value="sandbox">{copy.environments.sandbox}</option>
          <option value="production">{copy.environments.production}</option>
        </Select>
      </FormField>

      <FormField
        label={copy.fields.accountNumber.label}
        name="dhlAccountNumber"
        error={errors.dhlAccountNumber?.message}
        description={copy.fields.accountNumber.description}
      >
        <Input
          className="mono-text"
          inputMode="numeric"
          maxLength={7}
          value={form.watch('dhlAccountNumber') ?? ''}
          onChange={(event) => syncStructuredToJson('dhlAccountNumber', event.target.value)}
          placeholder="1234567"
          disabled={!configIsParseable}
          invalid={Boolean(errors.dhlAccountNumber)}
        />
      </FormField>

      <FormField
        label={copy.fields.labelType.label}
        name="dhlLabelType"
        error={errors.dhlLabelType?.message}
        description={copy.fields.labelType.description}
      >
        <Select
          value={form.watch('dhlLabelType') ?? ''}
          onChange={(event) => syncStructuredToJson('dhlLabelType', event.target.value)}
          disabled={!configIsParseable}
          invalid={Boolean(errors.dhlLabelType)}
        >
          {DHL_LABEL_TYPE_VALUES.map((value) => (
            <option key={value} value={value}>
              {copy.labelTypes[value]}
            </option>
          ))}
        </Select>
      </FormField>

      <fieldset className="setting-card" disabled={!configIsParseable}>
        <legend className="setting-card__legend">{settings.senderHeading}</legend>
        {DHL_SENDER_FIELDS.map(({ suffix }) => {
          const field = dhlSenderFormField(suffix);
          const fieldCopy: { label: string; placeholder?: string; description?: string } =
            copy.fields[`sender${suffix}`];
          return (
            <FormField
              key={field}
              label={fieldCopy.label}
              name={field}
              error={errors[field]?.message}
              description={fieldCopy.description}
            >
              <Input
                value={form.watch(field) ?? ''}
                onChange={(event) => syncStructuredToJson(field, event.target.value)}
                placeholder={fieldCopy.placeholder ?? SENDER_PLACEHOLDERS[suffix]}
                invalid={Boolean(errors[field])}
              />
            </FormField>
          );
        })}
      </fieldset>
    </>
  );
}
