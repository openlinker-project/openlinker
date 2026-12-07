/**
 * DHL Parcel Polska Setup Form
 *
 * Guided wizard for a DHL Parcel Polska courier connection. Steps:
 *   1. Account & credentials - name, API key name, password, environment,
 *      customer number, label format
 *   2. Sender address - printed on every label
 *   3. Review & connect
 *
 * The connection test needs a saved connection (`POST /connections/:id/test`),
 * so the wizard runs it straight after the create and shows DHL's own answer
 * on the created screen - a wrong key name (DHL fault 100) or a customer
 * number the account does not own surfaces there, before the operator buys a
 * label. Mirrors the DPD wizard otherwise.
 *
 * @module plugins/dhl/components
 */
import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type Path } from 'react-hook-form';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CarrierNextStep,
  WizardCreatedScreen,
  createdConnectionLandingPath,
  describeConnectionTestFailure,
  isFromOmsSetup,
  useCreateConnectionMutation,
  useTestConnectionMutation,
  type ConnectionTestResult,
} from '../../../features/connections';
import { captureDemoEvent } from '../../../features/demo';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, renderRich, useFormat } from '../../../shared/i18n';
import { usePlatform } from '../../../shared/plugins';
import { Alert } from '../../../shared/ui/alert';
import { BackLink } from '../../../shared/ui/back-link';
import { Button } from '../../../shared/ui/button';
import { FormErrorSummary } from '../../../shared/ui/form-error-summary';
import { FormField } from '../../../shared/ui/form-field';
import { Input } from '../../../shared/ui/input';
import { Select } from '../../../shared/ui/select';
import { SetupStepper } from '../../../shared/ui/setup-stepper';
import { useToast } from '../../../shared/ui/toast-provider';
import { WizardLayout } from '../../../shared/ui/wizard-layout';
import {
  DHL_LABEL_TYPE_VALUES,
  DHL_PLATFORM_TYPE,
  DHL_SENDER_FIELDS,
  DHL_SETUP_DEFAULT_VALUES,
  dhlSetupSchema,
  toCreateConnectionInput,
  type DhlSetupFormSubmission,
  type DhlSetupFormValues,
} from '../dhl-setup.schema';
import { useDhlMessages } from '../messages';

// Analytics step names, kept in English so events stay comparable across languages.
const STEP_EVENT_IDS = ['Account & credentials', 'Sender address', 'Review & connect'] as const;

const SENDER_FORM_FIELDS = DHL_SENDER_FIELDS.map(
  ({ suffix }) => `sender${suffix}` as const,
);

const STEP_FIELDS: ReadonlyArray<ReadonlyArray<Path<DhlSetupFormValues>>> = [
  ['name', 'username', 'password', 'environment', 'accountNumber', 'labelType'],
  SENDER_FORM_FIELDS,
  [],
];

const SENDER_PLACEHOLDERS: Partial<Record<(typeof SENDER_FORM_FIELDS)[number], string>> = {
  senderHouseNumber: '1',
  senderPostalCode: '00-001',
  senderPhone: '+48111222333',
};

export function DhlSetupForm(): ReactElement {
  const copy = useDhlMessages().dhlSetupForm;
  const format = useFormat();
  const platform = usePlatform(DHL_PLATFORM_TYPE)?.displayName ?? copy.platformFallback;
  const STEP_LABELS = [copy.steps.account, copy.steps.sender, copy.steps.review];
  const createConnection = useCreateConnectionMutation();
  const testConnection = useTestConnectionMutation();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const form = useForm<DhlSetupFormValues, undefined, DhlSetupFormSubmission>({
    defaultValues: DHL_SETUP_DEFAULT_VALUES,
    resolver: zodResolver(dhlSetupSchema),
    mode: 'onBlur',
  });

  const [created, setCreated] = useState<{ id: string; name: string } | null>(null);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<ReadonlySet<number>>(new Set());

  useEffect(() => {
    function handleBeforeUnload(event: BeforeUnloadEvent): void {
      if (!form.formState.isDirty) return;
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [form.formState.isDirty]);

  const validationMessages = Object.values(form.formState.errors).flatMap((fieldError) =>
    fieldError?.message ? [String(fieldError.message)] : [],
  );

  async function goNext(): Promise<void> {
    const fields = STEP_FIELDS[stepIndex];
    if (fields.length > 0) {
      const valid = await form.trigger([...fields]);
      if (!valid) return;
    }
    setCompletedSteps((prev) => new Set(prev).add(stepIndex));
    captureDemoEvent('demo_connection_wizard_step_advanced', {
      platform: DHL_PLATFORM_TYPE,
      step: STEP_EVENT_IDS[stepIndex],
    });
    setStepIndex((i) => Math.min(i + 1, STEP_LABELS.length - 1));
  }

  function goBack(): void {
    setStepIndex((i) => Math.max(i - 1, 0));
  }

  // A submit before the last step is Enter in a field, or the click that
  // advanced to the last step landing on the Create button that replaced Next.
  // Either way it means "Next", never "Create" (the review step must be seen).
  function handleFormSubmit(event: FormEvent<HTMLFormElement>): void {
    if (stepIndex < STEP_LABELS.length - 1) {
      event.preventDefault();
      void goNext();
      return;
    }
    void onSubmit(event);
  }

  async function runTest(connectionId: string): Promise<void> {
    // Cleared first so a re-test that rejects cannot sit beside a stale result.
    setTestResult(null);
    try {
      setTestResult(await testConnection.mutateAsync(connectionId));
    } catch {
      // surfaced via testConnection.error
    }
  }

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const result = await createConnection.mutateAsync(toCreateConnectionInput(values));
      form.reset(values, { keepValues: true, keepDirty: false });
      showToast({
        tone: 'success',
        title: copy.createdTitle,
        description: interpolate(copy.createdDescription, { platform, name: result.name }),
      });
      // A new carrier ships nothing until a delivery method is routed to it,
      // so the operator lands where that next step is offered (#3958).
      if (isFromOmsSetup(searchParams)) {
        void navigate(createdConnectionLandingPath(result.id, true));
        return;
      }
      setCreated({ id: result.id, name: result.name });
      void runTest(result.id);
    } catch {
      return;
    }
  });

  const values = form.watch();
  const errors = form.formState.errors;

  if (created) {
    return (
      <WizardLayout
        stepper={
          <SetupStepper
            steps={STEP_LABELS}
            currentStep={STEP_LABELS.length - 1}
            completedSteps={new Set(STEP_LABELS.map((_, index) => index))}
          />
        }
      >
        <WizardCreatedScreen
          connectionId={created.id}
          connectionName={created.name}
          title={copy.createdTitle}
          extraActions={
            <Button
              tone="secondary"
              type="button"
              onClick={() => void runTest(created.id)}
              disabled={testConnection.isPending}
            >
              {testConnection.isPending ? copy.test.testing : copy.test.test}
            </Button>
          }
        >
          {testResult ? (
            <Alert
              tone={testResult.success ? 'success' : 'error'}
              title={testResult.success ? copy.test.passed : copy.test.failed}
            >
              {testResult.success ? null : (
                <>
                  <p>{describeConnectionTestFailure(testResult)}</p>
                  <p>{copy.test.fixHint}</p>
                </>
              )}
              {testResult.success && typeof testResult.latencyMs === 'number'
                ? interpolate(copy.test.latency, { ms: format.number(testResult.latencyMs) })
                : null}
            </Alert>
          ) : null}
          {testConnection.error ? (
            <Alert tone="error" title={copy.test.error}>
              {describeApiError(testConnection.error, 'dhl')}
            </Alert>
          ) : null}
          <CarrierNextStep connectionId={created.id} />
        </WizardCreatedScreen>
      </WizardLayout>
    );
  }

  return (
    <WizardLayout
      stepper={
        <SetupStepper steps={STEP_LABELS} currentStep={stepIndex} completedSteps={completedSteps} />
      }
    >
      <form className="wizard-card" onSubmit={handleFormSubmit} noValidate>
        <BackLink to="/connections/new" label={copy.connections} className="wizard-card__back" />

        {form.formState.submitCount > 0 && validationMessages.length > 0 ? (
          <FormErrorSummary errors={validationMessages} />
        ) : null}
        {createConnection.error ? (
          <Alert tone="error" title={copy.createError}>
            {describeApiError(createConnection.error, 'connections')}
          </Alert>
        ) : null}

        {stepIndex === 0 ? (
          <>
            <Alert tone="info" title={copy.beforeYouStart.title}>
              {renderRich(copy.beforeYouStart.body, { strong: (text) => <strong>{text}</strong> })}
            </Alert>

            <FormField label={copy.fields.name.label} name="name" error={errors.name?.message}>
              <Input
                {...form.register('name')}
                placeholder={interpolate(copy.fields.name.placeholder, { platform })}
                invalid={Boolean(errors.name)}
              />
            </FormField>

            <FormField
              label={copy.fields.username.label}
              name="username"
              error={errors.username?.message}
              description={copy.fields.username.description}
            >
              <Input
                {...form.register('username')}
                className="mono-text"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder="OPENLINKER_test"
                invalid={Boolean(errors.username)}
              />
            </FormField>

            <FormField
              label={copy.fields.password.label}
              name="password"
              error={errors.password?.message}
              description={copy.fields.password.description}
            >
              <Input
                {...form.register('password')}
                type="password"
                autoComplete="off"
                invalid={Boolean(errors.password)}
              />
            </FormField>

            <FormField
              label={copy.fields.environment.label}
              name="environment"
              error={errors.environment?.message}
            >
              <Select {...form.register('environment')} invalid={Boolean(errors.environment)}>
                <option value="sandbox">{copy.environments.sandbox}</option>
                <option value="production">{copy.environments.production}</option>
              </Select>
            </FormField>

            <FormField
              label={copy.fields.accountNumber.label}
              name="accountNumber"
              error={errors.accountNumber?.message}
              description={copy.fields.accountNumber.description}
            >
              <Input
                {...form.register('accountNumber')}
                className="mono-text"
                inputMode="numeric"
                maxLength={7}
                placeholder="1234567"
                invalid={Boolean(errors.accountNumber)}
              />
            </FormField>

            <FormField
              label={copy.fields.labelType.label}
              name="labelType"
              error={errors.labelType?.message}
              description={copy.fields.labelType.description}
            >
              <Select {...form.register('labelType')} invalid={Boolean(errors.labelType)}>
                {DHL_LABEL_TYPE_VALUES.map((value) => (
                  <option key={value} value={value}>
                    {copy.labelTypes[value]}
                  </option>
                ))}
              </Select>
            </FormField>
          </>
        ) : null}

        {stepIndex === 1 ? (
          <>
            <Alert tone="info" title={copy.senderAddress.title}>
              {interpolate(copy.senderAddress.body, { platform })}
            </Alert>
            {SENDER_FORM_FIELDS.map((field) => {
              const fieldCopy: { label: string; placeholder?: string; description?: string } =
                copy.fields[field];
              return (
                <FormField
                  key={field}
                  label={fieldCopy.label}
                  name={field}
                  error={errors[field]?.message}
                  description={fieldCopy.description}
                >
                  <Input
                    {...form.register(field)}
                    placeholder={fieldCopy.placeholder ?? SENDER_PLACEHOLDERS[field]}
                    invalid={Boolean(errors[field])}
                  />
                </FormField>
              );
            })}
          </>
        ) : null}

        {stepIndex === 2 ? (
          <dl className="wizard-review-list">
            <dt>{copy.review.name}</dt>
            <dd>{values.name || '-'}</dd>
            <dt>{copy.fields.username.label}</dt>
            <dd className="mono-text">{values.username || '-'}</dd>
            <dt>{copy.fields.environment.label}</dt>
            <dd>{copy.environments[values.environment]}</dd>
            <dt>{copy.fields.accountNumber.label}</dt>
            <dd className="mono-text">{values.accountNumber || '-'}</dd>
            <dt>{copy.fields.labelType.label}</dt>
            <dd>{copy.labelTypes[values.labelType]}</dd>
            <dt>{copy.review.sender}</dt>
            <dd>
              {[
                [values.senderStreet, values.senderHouseNumber].filter(Boolean).join(' '),
                values.senderPostalCode,
                values.senderCity,
              ]
                .filter(Boolean)
                .join(', ') || '-'}
            </dd>
          </dl>
        ) : null}

        <div className="wizard-actions">
          <div className="wizard-actions__group">
            {stepIndex > 0 ? (
              <Button tone="secondary" type="button" onClick={goBack}>
                {copy.back}
              </Button>
            ) : null}
          </div>
          <div className="wizard-actions__group">
            {stepIndex < STEP_LABELS.length - 1 ? (
              <Button key="next" type="button" onClick={() => void goNext()}>
                {copy.next}
              </Button>
            ) : (
              <Button key="submit" type="submit" disabled={createConnection.isPending}>
                {createConnection.isPending ? copy.creating : copy.create}
              </Button>
            )}
          </div>
        </div>
      </form>
    </WizardLayout>
  );
}
