/**
 * wFirma Bank Account Field
 *
 * Picks the account printed on transfer invoices from the ones wFirma
 * knows. Shared by the setup page and the connection page. Nothing is changed
 * in wFirma: the number is sent with each invoice.
 *
 * @module plugins/wfirma/components
 */
import type { ReactElement } from 'react';
import { FormField, Select } from '@openlinker/ui';
import { useBankAccountsQuery, type BankAccount } from '../../../features/connections';
import { interpolate } from '../../../shared/i18n';
import { useWfirmaMessages } from '../messages';

/** The part of an account that is saved on the connection. */
export type BankAccountSnapshot = Pick<BankAccount, 'id' | 'accountNumber' | 'bankName'>;

interface WfirmaBankAccountFieldProps {
  connectionId: string;
  value: BankAccountSnapshot | null;
  onChange: (account: BankAccountSnapshot | null) => void;
  disabled?: boolean;
}

export function WfirmaBankAccountField({
  connectionId,
  value,
  onChange,
  disabled = false,
}: WfirmaBankAccountFieldProps): ReactElement {
  const copy = useWfirmaMessages().bankAccount;
  const accounts = useBankAccountsQuery(connectionId, { enabled: true });

  if (accounts.isLoading) return <p className="muted-text">{copy.checking}</p>;
  if (accounts.isError) return <p className="muted-text">{copy.checkFailed}</p>;
  const list = accounts.data ?? [];
  // A saved account that is gone from wFirma still goes on invoices, so it stays visible.
  const savedIsGone = value !== null && !list.some((account) => account.id === value.id);
  if (list.length === 0 && !savedIsGone) return <p className="muted-text">{copy.none}</p>;

  return (
    <FormField
      label={copy.label}
      name="wfirmaBankAccount"
      description={savedIsGone ? copy.gone : copy.description}
    >
      <Select
        value={value?.id ?? ''}
        disabled={disabled}
        onChange={(event) => {
          const account = list.find(({ id }) => id === event.target.value);
          onChange(
            account
              ? { id: account.id, accountNumber: account.accountNumber, bankName: account.bankName }
              : null,
          );
        }}
      >
        <option value="">{copy.unset}</option>
        {savedIsGone && value ? (
          <option value={value.id}>
            {interpolate(copy.option, { bank: value.bankName, number: value.accountNumber })}
          </option>
        ) : null}
        {list.map((account) => (
          <option key={account.id} value={account.id}>
            {interpolate(copy.option, { bank: account.bankName, number: account.accountNumber })}
          </option>
        ))}
      </Select>
    </FormField>
  );
}
