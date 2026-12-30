/**
 * wFirma Structured Section
 *
 * The wFirma settings on the connection page: company, payment method and bank
 * account. The keys are edited in the credentials panel.
 *
 * @module plugins/wfirma/components
 */
import type { ReactElement } from 'react';
import { FormField, Input, Select } from '@openlinker/ui';
import type { StructuredConfigSectionProps } from '../../../shared/plugins';
import { WFIRMA_PAYMENT_METHODS } from '../wfirma-config';
import { useWfirmaMessages } from '../messages';
import {
  WfirmaBankAccountField,
  type BankAccountSnapshot,
} from './wfirma-bank-account-field';

export function WfirmaStructuredSection({
  connection,
  form,
  configIsParseable,
  syncStructuredToJson,
}: StructuredConfigSectionProps): ReactElement {
  const messages = useWfirmaMessages();
  const { fields } = messages;
  const { errors } = form.formState;
  const paymentMethod = form.watch('wfirmaPaymentMethod') || 'transfer';
  const bankAccount = form.watch('wfirmaBankAccount');
  const companyId = form.watch('wfirmaCompanyId') ?? '';
  // Accounts are read for the SAVED company, so none can be picked for a new one yet.
  const companyChanged = companyId.trim() !== (connection.config?.companyId ?? '');

  return (
    <>
      <FormField
        label={fields.companyId.label}
        name="wfirmaCompanyId"
        description={fields.companyId.description}
        error={errors.wfirmaCompanyId?.message}
      >
        <Input
          value={companyId}
          onChange={(event) => {
            syncStructuredToJson('wfirmaCompanyId', event.target.value);
            // An account belongs to one company.
            syncStructuredToJson('wfirmaBankAccount', '');
          }}
          inputMode="numeric"
          autoComplete="off"
          disabled={!configIsParseable}
          invalid={Boolean(errors.wfirmaCompanyId)}
        />
      </FormField>

      <FormField
        label={fields.paymentMethod.label}
        name="wfirmaPaymentMethod"
        description={fields.paymentMethod.description}
      >
        <Select
          value={paymentMethod}
          onChange={(event) => syncStructuredToJson('wfirmaPaymentMethod', event.target.value)}
          disabled={!configIsParseable}
        >
          {WFIRMA_PAYMENT_METHODS.map((method) => (
            <option key={method} value={method}>
              {fields.paymentMethod.options[method]}
            </option>
          ))}
        </Select>
      </FormField>

      {/* Shown for every default: an order paid by transfer uses the account whatever the default is. */}
      {companyChanged ? (
        <p className="muted-text">{messages.bankAccount.companyChanged}</p>
      ) : (
        <WfirmaBankAccountField
          connectionId={connection.id}
          value={bankAccount ? (JSON.parse(bankAccount) as BankAccountSnapshot) : null}
          onChange={(account) =>
            syncStructuredToJson('wfirmaBankAccount', account ? JSON.stringify(account) : '')
          }
          disabled={!configIsParseable}
        />
      )}
    </>
  );
}
