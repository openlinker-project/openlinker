/**
 * InPost Von Halsky setup form
 *
 * Creates the connection of one InPost Von Halsky store and tests it right
 * after the create, because the test needs a saved connection. A failed test
 * says what to fix and links to the edit page. InPost gives no list of stores
 * for this login, so the operator types the organization ID.
 *
 * The order start is asked only when the adapter metadata lists `OrderSource`,
 * and only then sent: the API refuses it for an adapter that reads no orders.
 * The submit waits for that metadata, so nobody creates a connection before the
 * choice could appear.
 *
 * @module plugins/inpost-vonhalsky/components
 */
import { useEffect, useState, type ReactElement } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { useAdaptersQuery } from '../../../features/adapters';
import {
  AfterSetup,
  CREDENTIALS_FOCUS_STATE,
  ORDER_SYNC_START_DEFAULT_VALUE,
  OrderSyncStartSection,
  WizardCreatedScreen,
  collectFormErrorMessages,
  describeConnectionTestFailure,
  readsOrders,
  useCreateConnectionMutation,
  useTestConnectionMutation,
  type ConnectionTestResult,
} from '../../../features/connections';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { renderRich } from '../../../shared/i18n';
import { Alert, BackLink, Button, FormErrorSummary, FormField, Input, Select } from '@openlinker/ui';
import { describeVonHalskyTestFailure } from '../describe-vonhalsky-test-failure';
import { useVonHalskyMessages } from '../messages';
import {
  VONHALSKY_ADAPTER_KEY,
  VONHALSKY_SCOPES,
  VONHALSKY_SETUP_DEFAULT_VALUES,
  toCreateConnectionInput,
  vonHalskySetupSchema,
  type VonHalskySetupFormSubmission,
  type VonHalskySetupFormValues,
} from '../vonhalsky-setup.schema';
import { VonHalskyShippingNotice } from './inpost-vonhalsky-shipping-notice';

const strong = (text: string): ReactElement => <strong>{text}</strong>;

export function VonHalskySetupForm(): ReactElement {
  const messages = useVonHalskyMessages();
  const copy = messages.setupForm;
  const createConnection = useCreateConnectionMutation();
  const testConnection = useTestConnectionMutation();
  const adapters = useAdaptersQuery();
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const form = useForm<VonHalskySetupFormValues, undefined, VonHalskySetupFormSubmission>({
    defaultValues: VONHALSKY_SETUP_DEFAULT_VALUES,
    resolver: zodResolver(vonHalskySetupSchema),
    mode: 'onBlur',
  });
  const { errors, isDirty, submitCount } = form.formState;

  const adapterReadsOrders = readsOrders(
    adapters.data?.find((adapter) => adapter.adapterKey === VONHALSKY_ADAPTER_KEY)?.supportedCapabilities,
  );

  useEffect(() => {
    if (!isDirty || created !== null) return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isDirty, created]);

  async function runTest(connectionId: string): Promise<void> {
    // Cleared first, so a test that cannot run never sits beside an old result.
    setTestResult(null);
    try {
      setTestResult(await testConnection.mutateAsync(connectionId));
    } catch {
      // Shown through testConnection.error.
    }
  }

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const connection = await createConnection.mutateAsync(
        toCreateConnectionInput(values, adapterReadsOrders),
      );
      setCreated({ id: connection.id, name: connection.name });
      // The form object outlives its fields, so the secret is dropped by hand.
      form.resetField('clientSecret', { defaultValue: '' });
      void runTest(connection.id);
    } catch {
      // Shown through createConnection.error.
    }
  });

  if (created) {
    return (
      <WizardCreatedScreen
        connectionId={created.id}
        connectionName={created.name}
        title={copy.createdTitle}
        showTargetShop
      >
        {/* The connections page folds this screen away once the connection exists. */}
        <AfterSetup>
          {testResult ? <TestOutcome connectionId={created.id} result={testResult} /> : null}
          {testConnection.error ? (
            <Alert tone="error" title={copy.test.notRun}>
              {describeApiError(testConnection.error, 'connections')}
            </Alert>
          ) : null}
          <div className="form-actions">
            <Button
              tone="secondary"
              type="button"
              onClick={() => void runTest(created.id)}
              disabled={testConnection.isPending}
            >
              {testConnection.isPending ? copy.test.testing : copy.test.again}
            </Button>
          </div>
        </AfterSetup>
        <VonHalskyShippingNotice />
      </WizardCreatedScreen>
    );
  }

  const validationMessages = collectFormErrorMessages(errors);

  return (
    <form className="wizard-card" onSubmit={(event) => void onSubmit(event)} noValidate>
      <BackLink to="/connections/new" label={copy.back} className="wizard-card__back" />

      {submitCount > 0 && validationMessages.length > 0 ? (
        <FormErrorSummary errors={validationMessages} />
      ) : null}
      {createConnection.error ? (
        <Alert tone="error" title={copy.createFailed}>
          {describeApiError(createConnection.error, 'connections')}
        </Alert>
      ) : null}

      <Alert tone="info" title={copy.application.title}>
        <p>{renderRich(copy.application.create, { strong })}</p>
        <p>{renderRich(copy.application.method, { strong })}</p>
        <p>
          {copy.application.scopes} <span className="mono-text">{VONHALSKY_SCOPES.join(', ')}</span>
        </p>
      </Alert>

      <FormField label={copy.fields.name.label} name="name" error={errors.name?.message}>
        <Input
          {...form.register('name')}
          placeholder={copy.fields.name.placeholder}
          invalid={Boolean(errors.name)}
        />
      </FormField>

      <FormField
        label={copy.fields.environment.label}
        name="environment"
        description={copy.fields.environment.description}
        error={errors.environment?.message}
      >
        <Select {...form.register('environment')} invalid={Boolean(errors.environment)}>
          <option value="production">{copy.environments.production}</option>
          <option value="stage">{copy.environments.stage}</option>
        </Select>
      </FormField>

      <FormField
        label={copy.fields.clientId.label}
        name="clientId"
        description={copy.fields.clientId.description}
        error={errors.clientId?.message}
      >
        <Input
          {...form.register('clientId')}
          className="mono-text"
          autoComplete="off"
          invalid={Boolean(errors.clientId)}
        />
      </FormField>

      <FormField
        label={copy.fields.clientSecret.label}
        name="clientSecret"
        description={copy.fields.clientSecret.description}
        error={errors.clientSecret?.message}
      >
        <Input
          {...form.register('clientSecret')}
          type="password"
          autoComplete="off"
          invalid={Boolean(errors.clientSecret)}
        />
      </FormField>

      <FormField
        label={copy.fields.organizationId.label}
        name="organizationId"
        description={copy.fields.organizationId.description}
        error={errors.organizationId?.message}
      >
        <Input
          {...form.register('organizationId')}
          className="mono-text"
          autoComplete="off"
          placeholder="00000000-0000-0000-0000-000000000000"
          invalid={Boolean(errors.organizationId)}
        />
      </FormField>

      {/* While the metadata loads or after it fails, the section says so itself. */}
      {adapterReadsOrders || !adapters.isSuccess ? (
        <OrderSyncStartSection
          adapterKey={VONHALSKY_ADAPTER_KEY}
          value={form.watch('orderSyncStart') ?? ORDER_SYNC_START_DEFAULT_VALUE}
          onChange={(next) =>
            form.setValue('orderSyncStart', next, { shouldDirty: true, shouldValidate: true })
          }
          error={errors.orderSyncStart?.from?.message}
          separated
        />
      ) : null}

      <VonHalskyShippingNotice opensNewTab />

      <div className="form-actions">
        <Button type="submit" disabled={createConnection.isPending || adapters.isPending}>
          {createConnection.isPending ? copy.submitting : copy.submit}
        </Button>
      </div>
    </form>
  );
}

function TestOutcome({
  connectionId,
  result,
}: {
  readonly connectionId: string;
  readonly result: ConnectionTestResult;
}): ReactElement {
  const copy = useVonHalskyMessages().setupForm.test;
  if (result.success) {
    return (
      <Alert tone="success" title={copy.passed}>
        {copy.passedNote}
      </Alert>
    );
  }
  return (
    <Alert tone="error" title={copy.failed}>
      <p>{describeVonHalskyTestFailure(result) ?? describeConnectionTestFailure(result)}</p>
      <p>
        <Link
          className="link"
          to={`/connections/${connectionId}/edit`}
          state={result.outcome === 'unauthorized' ? CREDENTIALS_FOCUS_STATE : undefined}
        >
          {copy.fix}
        </Link>
      </p>
    </Alert>
  );
}
