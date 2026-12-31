/**
 * InPost Von Halsky structured section
 *
 * The environment and the organization ID on the edit-connection page. Both
 * name the store, so a saved value is shown read-only: the offer and order
 * links of the connection belong to that store, and the API refuses a change.
 * A value that was never saved, or that cannot be read, stays editable, with
 * the same help as the setup form, so the connection can be repaired.
 *
 * @module plugins/inpost-vonhalsky/components
 */
import type { ReactElement } from 'react';
import type { StructuredConfigSectionProps } from '../../../shared/plugins';
import { FormField, Input, Select } from '@openlinker/ui';
import { useVonHalskyMessages } from '../messages';
import { readFixedVonHalskyStore } from '../vonhalsky-connection-config';

export function VonHalskyStructuredSection({
  connection,
  form,
  configIsParseable,
  syncStructuredToJson,
}: StructuredConfigSectionProps): ReactElement {
  const messages = useVonHalskyMessages();
  const { fields, environments } = messages.setupForm;
  const fixedCopy = messages.connectionConfig;
  const errors = form.formState.errors;
  const environment = form.watch('vonHalskyEnvironment') ?? '';
  const fixed = readFixedVonHalskyStore(connection.config);

  return (
    <>
      {fixed.environment !== null ? (
        <FormField
          label={fields.environment.label}
          name="vonHalskyEnvironment"
          description={fixedCopy.environmentFixed}
        >
          <Input value={environments[fixed.environment]} disabled />
        </FormField>
      ) : (
        <FormField
          label={fields.environment.label}
          name="vonHalskyEnvironment"
          description={fields.environment.description}
          error={errors.vonHalskyEnvironment?.message}
        >
          <Select
            value={environment}
            onChange={(event) => syncStructuredToJson('vonHalskyEnvironment', event.target.value)}
            disabled={!configIsParseable}
            invalid={Boolean(errors.vonHalskyEnvironment)}
          >
            {environment === '' ? (
              <option value="">{messages.connectionConfig.environmentUnset}</option>
            ) : null}
            <option value="production">{environments.production}</option>
            <option value="stage">{environments.stage}</option>
          </Select>
        </FormField>
      )}

      {fixed.organizationId !== null ? (
        <FormField
          label={fields.organizationId.label}
          name="vonHalskyOrganizationId"
          description={fixedCopy.organizationIdFixed}
        >
          <Input className="mono-text" value={fixed.organizationId} disabled />
        </FormField>
      ) : (
        <FormField
          label={fields.organizationId.label}
          name="vonHalskyOrganizationId"
          description={fields.organizationId.description}
          error={errors.vonHalskyOrganizationId?.message}
        >
          <Input
            className="mono-text"
            value={form.watch('vonHalskyOrganizationId') ?? ''}
            onChange={(event) => syncStructuredToJson('vonHalskyOrganizationId', event.target.value)}
            disabled={!configIsParseable}
            invalid={Boolean(errors.vonHalskyOrganizationId)}
          />
        </FormField>
      )}
    </>
  );
}
