/**
 * Fakturownia Structured Section
 *
 * The Fakturownia settings on the connection page: account, payment method,
 * bank account, and the legal bases a `zw` or `np` line needs. The API token is
 * edited in the credentials panel.
 *
 * @module plugins/fakturownia/components
 */
import type { ReactElement } from 'react';
import { FormField, Input, Select } from '@openlinker/ui';
import type { StructuredConfigSectionProps } from '../../../shared/plugins';
import {
  FAKTUROWNIA_EXEMPTION_KINDS,
  FAKTUROWNIA_NP_TAX_KINDS,
  FAKTUROWNIA_PAYMENT_METHODS,
} from '../fakturownia-config';
import { useFakturowniaMessages } from '../messages';
import {
  FakturowniaBankAccountField,
  type BankAccountSnapshot,
} from './fakturownia-bank-account-field';

export function FakturowniaStructuredSection({
  connection,
  form,
  configIsParseable,
  syncStructuredToJson,
}: StructuredConfigSectionProps): ReactElement {
  const messages = useFakturowniaMessages();
  const { fields } = messages;
  const { errors } = form.formState;
  const paymentMethod = form.watch('fakturowniaPaymentMethod') || 'transfer';
  const bankAccount = form.watch('fakturowniaBankAccount');

  return (
    <>
      <FormField
        label={fields.subdomain.label}
        name="fakturowniaSubdomain"
        description={fields.subdomain.description}
        error={errors.fakturowniaSubdomain?.message}
      >
        <Input
          value={form.watch('fakturowniaSubdomain') ?? ''}
          onChange={(event) => syncStructuredToJson('fakturowniaSubdomain', event.target.value)}
          autoComplete="off"
          disabled={!configIsParseable}
          invalid={Boolean(errors.fakturowniaSubdomain)}
        />
      </FormField>

      <FormField
        label={fields.paymentMethod.label}
        name="fakturowniaPaymentMethod"
        description={fields.paymentMethod.description}
      >
        <Select
          value={paymentMethod}
          onChange={(event) => syncStructuredToJson('fakturowniaPaymentMethod', event.target.value)}
          disabled={!configIsParseable}
        >
          {FAKTUROWNIA_PAYMENT_METHODS.map((method) => (
            <option key={method} value={method}>
              {fields.paymentMethod.options[method]}
            </option>
          ))}
        </Select>
      </FormField>

      {/* Shown for every default: an order paid by transfer uses the account whatever the default is. */}
      <FakturowniaBankAccountField
        connectionId={connection.id}
        value={bankAccount ? (JSON.parse(bankAccount) as BankAccountSnapshot) : null}
        onChange={(account) =>
          syncStructuredToJson('fakturowniaBankAccount', account ? JSON.stringify(account) : '')
        }
        disabled={!configIsParseable}
      />

      <FormField
        label={fields.exemptionKind.label}
        name="fakturowniaExemptionKind"
        description={fields.exemptionKind.description}
        error={errors.fakturowniaExemptionKind?.message}
      >
        <Select
          value={form.watch('fakturowniaExemptionKind') ?? ''}
          onChange={(event) => syncStructuredToJson('fakturowniaExemptionKind', event.target.value)}
          disabled={!configIsParseable}
          invalid={Boolean(errors.fakturowniaExemptionKind)}
        >
          <option value="">{fields.notSet}</option>
          {FAKTUROWNIA_EXEMPTION_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {fields.exemptionKind.options[kind]}
            </option>
          ))}
        </Select>
      </FormField>

      <FormField
        label={fields.exemptionText.label}
        name="fakturowniaExemptionText"
        description={fields.exemptionText.description}
        error={errors.fakturowniaExemptionText?.message}
      >
        <Input
          value={form.watch('fakturowniaExemptionText') ?? ''}
          onChange={(event) => syncStructuredToJson('fakturowniaExemptionText', event.target.value)}
          maxLength={256}
          autoComplete="off"
          disabled={!configIsParseable}
          invalid={Boolean(errors.fakturowniaExemptionText)}
        />
      </FormField>

      <FormField
        label={fields.npTaxKind.label}
        name="fakturowniaNpTaxKind"
        description={fields.npTaxKind.description}
      >
        <Select
          value={form.watch('fakturowniaNpTaxKind') ?? ''}
          onChange={(event) => syncStructuredToJson('fakturowniaNpTaxKind', event.target.value)}
          disabled={!configIsParseable}
        >
          <option value="">{fields.notSet}</option>
          {FAKTUROWNIA_NP_TAX_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {fields.npTaxKind.options[kind]}
            </option>
          ))}
        </Select>
      </FormField>
    </>
  );
}
