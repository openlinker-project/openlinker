/**
 * wFirma Setup Form
 *
 * One step: name, the three keys, the company ID and payment method. Creating the
 * connection runs the test right away, so a wrong key or company shows here and
 * not on the first invoice. After that the operator can pick the bank
 * account for transfers.
 *
 * @module plugins/wfirma/components
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  BackLink,
  Button,
  FormErrorSummary,
  FormField,
  Input,
  Select,
} from '@openlinker/ui';
import {
  describeConnectionTestFailure,
  useCreateConnectionMutation,
  useTestConnectionMutation,
  useUpdateConnectionMutation,
  type Connection,
} from '../../../features/connections';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, renderRich } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { WFIRMA_KEYS, WFIRMA_PAYMENT_METHODS } from '../wfirma-config';
import { useWfirmaMessages } from '../messages';
import {
  WfirmaBankAccountField,
  type BankAccountSnapshot,
} from './wfirma-bank-account-field';
import {
  WFIRMA_SETUP_DEFAULTS,
  createWfirmaSetupSchema,
  toCreateConnectionInput,
  type WfirmaSetupSubmission,
  type WfirmaSetupValues,
} from './wfirma-setup.schema';

export function WfirmaSetupForm(): ReactElement {
  const messages = useWfirmaMessages();
  const { setupForm: copy, fields } = messages;
  const schema = useMemo(() => createWfirmaSetupSchema(messages.errors), [messages.errors]);
  const createConnection = useCreateConnectionMutation();
  const testConnection = useTestConnectionMutation();
  const updateConnection = useUpdateConnectionMutation();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [created, setCreated] = useState<Connection | null>(null);
  const [bankAccount, setBankAccount] = useState<BankAccountSnapshot | null>(null);

  const form = useForm<WfirmaSetupValues, undefined, WfirmaSetupSubmission>({
    defaultValues: WFIRMA_SETUP_DEFAULTS,
    resolver: zodResolver(schema),
    mode: 'onBlur',
  });
  const { errors, isDirty, submitCount } = form.formState;
  const locked = created !== null;

  useEffect(() => {
    if (!isDirty || locked) return undefined;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isDirty, locked]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const connection = await createConnection.mutateAsync(toCreateConnectionInput(values));
      setCreated(connection);
      showToast({
        tone: 'success',
        title: copy.created.title,
        description: interpolate(copy.created.description, { name: connection.name }),
      });
      testConnection.mutate(connection.id);
    } catch {
      // Shown from createConnection.error.
    }
  });

  const onPickBankAccount = (account: BankAccountSnapshot | null): void => {
    if (!created) return;
    const previous = bankAccount;
    setBankAccount(account);
    updateConnection.mutate(
      {
        connectionId: created.id,
        input: { config: { ...(created.config ?? {}), bankAccount: account } },
      },
      {
        onError: (error) => {
          setBankAccount(previous);
          showToast({
            tone: 'error',
            title: copy.bankAccountFailed,
            description: describeApiError(error, 'wfirma'),
          });
        },
      },
    );
  };

  const errorMessages = Object.values(errors).flatMap((fieldError) =>
    fieldError?.message ? [String(fieldError.message)] : [],
  );
  const testResult = testConnection.data;

  return (
    <form className="wizard-card" onSubmit={(event) => void onSubmit(event)} noValidate>
      <BackLink to="/connections/new" label={copy.back} className="wizard-card__back" />

      {submitCount > 0 && errorMessages.length > 0 ? (
        <FormErrorSummary errors={errorMessages} />
      ) : null}
      {createConnection.error ? (
        <Alert tone="error" title={copy.createError}>
          {describeApiError(createConnection.error, 'wfirma')}
        </Alert>
      ) : null}

      <Alert tone="info" title={copy.beforeYouStart.title}>
        {renderRich(copy.beforeYouStart.body, {
          strong: (text: string) => <strong>{text}</strong>,
        })}
      </Alert>

      <FormField
        label={copy.name.label}
        name="name"
        description={copy.name.description}
        error={errors.name?.message}
      >
        <Input
          {...form.register('name')}
          placeholder={copy.name.placeholder}
          autoComplete="off"
          disabled={locked}
          invalid={Boolean(errors.name)}
        />
      </FormField>

      {WFIRMA_KEYS.map((key) => (
        <FormField
          key={key}
          label={messages.keys[key].label}
          name={key}
          description={messages.keys[key].description}
          error={errors[key]?.message}
        >
          <Input
            {...form.register(key)}
            type="password"
            autoComplete="off"
            disabled={locked}
            invalid={Boolean(errors[key])}
          />
        </FormField>
      ))}

      <FormField
        label={fields.companyId.label}
        name="companyId"
        description={fields.companyId.description}
        error={errors.companyId?.message}
      >
        <Input
          {...form.register('companyId')}
          inputMode="numeric"
          autoComplete="off"
          disabled={locked}
          invalid={Boolean(errors.companyId)}
        />
      </FormField>

      <FormField
        label={fields.paymentMethod.label}
        name="defaultPaymentMethod"
        description={fields.paymentMethod.description}
      >
        <Select {...form.register('defaultPaymentMethod')} disabled={locked}>
          {WFIRMA_PAYMENT_METHODS.map((method) => (
            <option key={method} value={method}>
              {fields.paymentMethod.options[method]}
            </option>
          ))}
        </Select>
      </FormField>

      {created === null ? (
        <div className="form-actions">
          <Button type="submit" disabled={createConnection.isPending}>
            {createConnection.isPending ? copy.connecting : copy.connect}
          </Button>
        </div>
      ) : (
        <>
          {testResult && !testConnection.isPending ? (
            <Alert
              tone={testResult.success ? 'success' : 'error'}
              title={testResult.success ? copy.test.passed : copy.test.failed}
            >
              {testResult.success ? copy.test.ksefNote : describeConnectionTestFailure(testResult)}
              {/* The fix for a refused key is on the connection page: this form is done. */}
              {testResult.success ? null : <p>{copy.test.fixHint}</p>}
            </Alert>
          ) : null}
          {testConnection.error ? (
            <Alert tone="error" title={copy.test.unable}>
              {describeApiError(testConnection.error, 'wfirma')}
            </Alert>
          ) : null}

          {testResult?.success ? (
            <WfirmaBankAccountField
              connectionId={created.id}
              value={bankAccount}
              onChange={onPickBankAccount}
              disabled={updateConnection.isPending}
            />
          ) : null}

          <div className="form-actions">
            <Button
              type="button"
              tone="secondary"
              onClick={() => testConnection.mutate(created.id)}
              disabled={testConnection.isPending}
            >
              {testConnection.isPending ? copy.test.running : copy.test.run}
            </Button>
            <Button type="button" onClick={() => void navigate(`/connections/${created.id}`)}>
              {copy.done}
            </Button>
          </div>
        </>
      )}
    </form>
  );
}
