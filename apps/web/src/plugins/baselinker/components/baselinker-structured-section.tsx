/**
 * Base Structured Section
 *
 * The Base settings on the edit-connection page: the catalogue the connection
 * reads (shown, not editable), the price group, the language, the warehouse stock is
 * read from and how variant names are read. Whether stock is followed is the
 * `InventoryMaster` capability, set with the connection's capabilities.
 *
 * The pickers are fed by the account's own lists. When Base cannot be read they
 * fall back to typed values, so a wrong one can still be fixed. A stored value
 * Base no longer lists stays selectable and is named as such.
 *
 * @module plugins/baselinker/components
 */
import type { ReactElement } from 'react';
import { Alert, FormField, Input, Select } from '@openlinker/ui';
import { useBaselinkerCataloguesQuery } from '../../../features/baselinker';
import { usePermission } from '../../../shared/auth/use-permission';
import { interpolate } from '../../../shared/i18n';
import type { StructuredConfigSectionProps } from '../../../shared/plugins';
import { readBaselinkerId } from '../baselinker-connection-config';
import { languageLabel, priceGroupLabel } from '../baselinker-options';
import { useBaselinkerMessages } from '../messages';

interface Option {
  value: string;
  label: string;
}

export function BaselinkerStructuredSection({
  connection,
  form,
  configIsParseable,
  syncStructuredToJson,
}: StructuredConfigSectionProps): ReactElement {
  const messages = useBaselinkerMessages();
  const copy = messages.structuredSection;
  const fields = messages.setupForm.fields;
  // The live read is an admin route; a read-only session would get a 403 and a
  // misleading "could not be read" alert, so it is skipped.
  const canWrite = usePermission('connections:write');
  const cataloguesQuery = useBaselinkerCataloguesQuery(connection.id, { enabled: canWrite });

  const inventoryId = readBaselinkerId(connection.config.inventoryId);
  const catalogue = cataloguesQuery.data?.find((option) => option.id === inventoryId);
  const catalogueMissing = cataloguesQuery.isSuccess && catalogue === undefined;
  const typed = !canWrite || cataloguesQuery.isError || catalogueMissing;

  /** `emptyIsChoice`: `''` is a value the operator may pick again, not only "not set yet". */
  function picker(
    field: 'baselinkerPriceGroupId' | 'baselinkerLanguage' | 'baselinkerWarehouseId',
    label: string,
    description: string,
    options: readonly Option[],
    emptyLabel: string,
    emptyIsChoice = false
  ): ReactElement {
    const value = form.watch(field) ?? '';
    const error = form.formState.errors[field]?.message;
    const common = {
      value,
      disabled: !configIsParseable,
      invalid: Boolean(error),
    };
    return (
      <FormField label={label} name={field} description={description} error={error}>
        {typed ? (
          <Input
            {...common}
            onChange={(event) => syncStructuredToJson(field, event.target.value)}
          />
        ) : (
          <Select
            {...common}
            disabled={!configIsParseable || cataloguesQuery.isLoading}
            aria-busy={cataloguesQuery.isLoading}
            onChange={(event) => syncStructuredToJson(field, event.target.value)}
          >
            {value === '' || emptyIsChoice ? <option value="">{emptyLabel}</option> : null}
            {value !== '' && !options.some((option) => option.value === value) ? (
              <option value={value}>
                {cataloguesQuery.isLoading ? copy.loading : interpolate(copy.unlisted, { value })}
              </option>
            ) : null}
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
      </FormField>
    );
  }

  function variantField(
    field: 'baselinkerVariantAxes' | 'baselinkerVariantSeparator',
    text: { label: string; description: string; placeholder?: string }
  ): ReactElement {
    const error = form.formState.errors[field]?.message;
    return (
      <FormField label={text.label} name={field} description={text.description} error={error}>
        <Input
          value={form.watch(field) ?? ''}
          placeholder={text.placeholder}
          disabled={!configIsParseable}
          invalid={Boolean(error)}
          onChange={(event) => syncStructuredToJson(field, event.target.value)}
        />
      </FormField>
    );
  }

  return (
    <>
      <FormField
        label={fields.inventoryId.label}
        name="baselinkerInventoryId"
        description={copy.catalogueDescription}
      >
        <Input
          value={catalogue?.name ?? interpolate(copy.catalogueById, { id: inventoryId || '-' })}
          readOnly
          disabled
        />
      </FormField>
      {cataloguesQuery.isError ? (
        <Alert tone="warning" density="compact">
          {copy.loadFailed}
        </Alert>
      ) : null}
      {catalogueMissing ? (
        <Alert tone="warning" density="compact">
          {copy.catalogueMissing}
        </Alert>
      ) : null}

      {picker(
        'baselinkerPriceGroupId',
        fields.priceGroupId.label,
        fields.priceGroupId.description,
        (catalogue?.priceGroups ?? []).map((group) => ({
          value: group.id,
          label: priceGroupLabel(group),
        })),
        copy.notSet
      )}
      {picker(
        'baselinkerLanguage',
        fields.language.label,
        fields.language.description,
        (catalogue?.languages ?? []).map((code) => ({ value: code, label: languageLabel(code) })),
        copy.defaultLanguage
      )}
      {picker(
        'baselinkerWarehouseId',
        fields.warehouseId.label,
        fields.warehouseId.description,
        (catalogue?.warehouses ?? []).map((warehouse) => ({
          value: warehouse.id,
          label: warehouse.name,
        })),
        fields.warehouseId.all,
        true
      )}

      {variantField('baselinkerVariantAxes', fields.variantAxes)}
      {(form.watch('baselinkerVariantAxes') ?? '').trim() === ''
        ? null
        : variantField('baselinkerVariantSeparator', fields.variantSeparator)}
    </>
  );
}
