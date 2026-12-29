/**
 * InPost Von Halsky structured section
 *
 * The environment and the organization ID on the edit-connection page, with
 * the same help as the setup form.
 *
 * @module plugins/inpost-vonhalsky/components
 */
import type { ReactElement } from 'react';
import type { StructuredConfigSectionProps } from '../../../shared/plugins';
import { FormField, Input, Select } from '@openlinker/ui';
import { useVonHalskyMessages } from '../messages';

export function VonHalskyStructuredSection({
  form,
  configIsParseable,
  syncStructuredToJson,
}: StructuredConfigSectionProps): ReactElement {
  const messages = useVonHalskyMessages();
  const { fields, environments } = messages.setupForm;
  const errors = form.formState.errors;
  const environment = form.watch('vonHalskyEnvironment') ?? '';

  return (
    <>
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
    </>
  );
}
