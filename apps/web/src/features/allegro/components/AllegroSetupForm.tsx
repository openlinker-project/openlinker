/**
 * Allegro Setup Form
 *
 * Multi-step wizard for creating an Allegro connection. Steps:
 *   1. Credentials — connection name, client ID, client secret
 *   2. Environment — sandbox vs production
 *   3. Product catalog — link to an existing ProductMaster connection, or
 *      declare that this connection has no catalogue (#4281): a marketplace-only
 *      install then ingests orders without any product behind the lines. "None"
 *      is preselected when the installation has no ProductMaster at all.
 *   4. Sales documents — how delivery appears on receipts and invoices
 *      (skipped when re-authenticating an existing connection)
 *   5. OAuth redirect — final review; submit redirects to Allegro's consent
 *      screen so the access token can come back through the callback page
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { useSearchParams } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type Path } from 'react-hook-form';
import { useStartAllegroOAuthMutation } from '../hooks/use-start-allegro-oauth-mutation';
import {
  ORDER_SYNC_START_DEFAULT_MODES,
  ORDER_SYNC_START_DEFAULT_VALUE,
  CatalogueModeFieldset,
  OrderSyncStartField,
  describeOrderSyncStart,
  useProductMasterConnections,
} from '../../connections';
import { useAdaptersQuery } from '../../adapters';
import {
  createAllegroSetupSchema,
  ALLEGRO_SETUP_DEFAULT_VALUES,
  toStartOAuthInput,
  type AllegroSetupFormSubmission,
  type AllegroSetupFormValues,
} from './allegro-setup.schema';
import { AllegroSetupSummary } from './allegro-setup-summary';
import {
  DEFAULT_DELIVERY_WIZARD_VALUE,
  DeliveryWizardStep,
  useDeliveryLineSuggestionsQuery,
  wizardRules,
  wizardSummaryRows,
} from '../../delivery-on-documents';
import { Alert, BackLink, Button, FormErrorSummary, FormField, Input, Select, SetupStepper } from '@openlinker/ui';
import { WizardLayout } from '../../../shared/ui/wizard-layout';
import { interpolate, renderRich, useFormat, useMessages } from '../../../shared/i18n';
import { usePlatform } from '../../../shared/plugins';
import { describeApiError } from '../../../shared/api/describe-api-error';

const STEP_COUNT = 6;

const SALES_DOCUMENTS_STEP = 3;
const ORDER_HISTORY_STEP = 4;
const REVIEW_STEP = 5;
const ALLEGRO_ADAPTER_KEY = 'allegro.publicapi.v1';

const STEP_FIELDS: ReadonlyArray<ReadonlyArray<Path<AllegroSetupFormValues>>> = [
  ['name', 'clientId', 'clientSecret'],
  ['environment'],
  ['masterCatalogConnectionId'],
  [],
  ['orderSyncStart'],
  [],
];

function maskSecret(secret: string): string {
  if (secret.length <= 4) return '•'.repeat(secret.length);
  return `${'•'.repeat(Math.max(0, secret.length - 4))}${secret.slice(-4)}`;
}

export function AllegroSetupForm(): ReactElement {
  const [searchParams] = useSearchParams();
  // When present, this OAuth run re-authenticates an existing connection in
  // place (rotating its credentials, clearing needs_reauth) instead of minting
  // a new one (#819).
  const reauthConnectionId = searchParams.get('reauth') ?? undefined;
  const startOAuth = useStartAllegroOAuthMutation();
  const copy = useMessages('allegro-core').allegroSetupForm;
  const schemaCopy = useMessages('allegro-core').allegroSetupSchema;
  const schema = useMemo(() => createAllegroSetupSchema(schemaCopy), [schemaCopy]);
  const platform = usePlatform('allegro')?.displayName ?? copy.fallbackPlatform;
  const stepLabels = [
    copy.steps.credentials,
    copy.steps.environment,
    copy.steps.productCatalogue,
    copy.steps.salesDocuments,
    copy.steps.orders,
    copy.steps.review,
  ];
  const orderStartCopy = useMessages('connections').orderSyncStart;
  const format = useFormat();
  const adaptersQuery = useAdaptersQuery();
  const orderSyncStartModes =
    adaptersQuery.data?.find((a) => a.adapterKey === ALLEGRO_ADAPTER_KEY)?.orderSyncStartModes ??
    ORDER_SYNC_START_DEFAULT_MODES;
  const orderWindowImport =
    adaptersQuery.data?.find((a) => a.adapterKey === ALLEGRO_ADAPTER_KEY)?.orderWindowImport ??
    false;
  const strong = { strong: (text: string) => <strong>{text}</strong> };
  const { connectionsQuery, productMasterConnections, autoSelectedConnectionId } =
    useProductMasterConnections();
  const form = useForm<AllegroSetupFormValues, undefined, AllegroSetupFormSubmission>({
    defaultValues: ALLEGRO_SETUP_DEFAULT_VALUES,
    resolver: zodResolver(schema),
    mode: 'onBlur',
  });

  const suggestionsQuery = useDeliveryLineSuggestionsQuery();
  const suggestions = suggestionsQuery.data?.suggestions ?? [];

  // Set once the operator picks a catalogue mode, so the "no ProductMaster yet"
  // preselection below never overrides an explicit choice.
  const catalogueModeTouched = useRef(false);
  // Set right before the redirect to Allegro's consent screen. The setup data
  // has already reached the API by then, so leaving is not a loss.
  // `formState.isDirty` cannot serve here: it updates on the next render, after
  // `beforeunload` has already fired (#4576).
  const leavingForOAuthRef = useRef(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<ReadonlySet<number>>(new Set());

  useEffect(() => {
    if (autoSelectedConnectionId) {
      form.setValue('masterCatalogConnectionId', autoSelectedConnectionId);
    }
  }, [autoSelectedConnectionId, form]);

  // An installation with no catalogue connection at all is the marketplace-only
  // case this mode exists for, so it starts on "None" (#4281). Not on a reauth,
  // which never touches config.
  useEffect(() => {
    if (reauthConnectionId || catalogueModeTouched.current) return;
    if (connectionsQuery.isSuccess && productMasterConnections.length === 0) {
      form.setValue('catalogueMode', 'none');
    }
  }, [connectionsQuery.isSuccess, productMasterConnections.length, reauthConnectionId, form]);

  useEffect(() => {
    function handleBeforeUnload(event: BeforeUnloadEvent): void {
      if (leavingForOAuthRef.current || !form.formState.isDirty) return;
      event.preventDefault();
      event.returnValue = '';
    }
    // Back from Allegro's consent page can restore this page from the
    // back/forward cache with the flag still set; re-arm the guard.
    function handlePageShow(event: PageTransitionEvent): void {
      if (event.persisted) leavingForOAuthRef.current = false;
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [form.formState.isDirty]);

  const validationMessages = Object.values(form.formState.errors).flatMap((fieldError) =>
    fieldError?.message ? [String(fieldError.message)] : []
  );

  async function goNext(): Promise<void> {
    const fields = STEP_FIELDS[stepIndex];
    if (fields.length > 0) {
      const valid = await form.trigger([...fields]);
      if (!valid) return;
    }
    const target = nextStep(stepIndex + 1, 1);
    setCompletedSteps((prev) => {
      const done = new Set(prev).add(stepIndex);
      // A stepped-over step reads as done, not as a gap in the stepper.
      if (target > stepIndex + 1) done.add(stepIndex + 1);
      return done;
    });
    setStepIndex(target);
  }

  function goBack(): void {
    setStepIndex((i) => nextStep(i - 1, -1));
  }

  // Re-authenticating rotates credentials only, so it has no sales-documents
  // question to ask: the step is stepped over in both directions (#3911).
  // The same goes for the order history: a reauth does not create a connection.
  function nextStep(candidate: number, direction: 1 | -1): number {
    let bounded = Math.min(Math.max(candidate, 0), STEP_COUNT - 1);
    while (
      reauthConnectionId &&
      (bounded === SALES_DOCUMENTS_STEP || bounded === ORDER_HISTORY_STEP)
    ) {
      bounded += direction;
    }
    return bounded;
  }

  // A submit before the last step is Enter in a field, or the click that
  // advanced to the last step landing on the Create button that replaced Next.
  // Either way it means "Next", never "Create" (the review step must be seen).
  function handleFormSubmit(event: FormEvent<HTMLFormElement>): void {
    if (stepIndex < STEP_COUNT - 1) {
      event.preventDefault();
      void goNext();
      return;
    }
    void onSubmit(event);
  }

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const redirectUri = `${window.location.origin}/integrations/allegro/connect/callback`;
      const { authorizationUrl } = await startOAuth.mutateAsync(
        toStartOAuthInput(values, redirectUri, reauthConnectionId, suggestions)
      );
      leavingForOAuthRef.current = true;
      window.location.assign(authorizationUrl);
    } catch {
      return;
    }
  });

  const values = form.watch();
  const deliveryValue = values.deliveryOnDocuments ?? DEFAULT_DELIVERY_WIZARD_VALUE;
  const deliverySummary = wizardSummaryRows(wizardRules(deliveryValue, suggestions))
    .map((row) => `${row.label}: ${row.value}`)
    .join('; ');
  const redirectUri = `${window.location.origin}/integrations/allegro/connect/callback`;
  const catalogueMode = values.catalogueMode ?? 'linked';
  const selectedCatalog = productMasterConnections.find(
    (c) => c.id === values.masterCatalogConnectionId
  );

  return (
    <WizardLayout
      stepper={
        <SetupStepper steps={stepLabels} currentStep={stepIndex} completedSteps={completedSteps} />
      }
      summary={
        <AllegroSetupSummary
          values={values}
          stepIndex={stepIndex}
          selectedCatalogName={selectedCatalog?.name ?? null}
          catalogueMode={catalogueMode}
          suggestions={suggestions}
          showDelivery={!reauthConnectionId}
        />
      }
    >
      <form className="wizard-card" onSubmit={handleFormSubmit} noValidate>
        <BackLink to="/connections/new" label={copy.backLabel} className="wizard-card__back" />

        {reauthConnectionId ? (
          <Alert tone="warning" title={copy.reauth.title}>
            {renderRich(copy.reauth.body, strong, { platform })}
          </Alert>
        ) : null}
        {form.formState.submitCount > 0 && validationMessages.length > 0 ? (
          <FormErrorSummary errors={validationMessages} />
        ) : null}
        {startOAuth.error ? (
          <Alert tone="error" title={copy.startFailed}>
            {describeApiError(startOAuth.error, 'allegro-core')}
          </Alert>
        ) : null}

        {stepIndex === 0 ? (
          <>
            <Alert tone="info" title={copy.beforeYouStart.title}>
              {renderRich(
                copy.beforeYouStart.body,
                {
                  link: (text) => (
                    <a href="https://developer.allegro.pl/" target="_blank" rel="noreferrer noopener">
                      {text}
                    </a>
                  ),
                  uri: (text) => <span className="mono-text">{text}</span>,
                },
                { platform, redirectUri },
              )}
            </Alert>

            <FormField
              label={copy.fields.name.label}
              name="name"
              error={form.formState.errors.name?.message}
              description={interpolate(copy.fields.name.description, { platform })}
            >
              <Input
                {...form.register('name')}
                placeholder={interpolate(copy.fields.name.placeholder, { platform })}
                invalid={Boolean(form.formState.errors.name)}
              />
            </FormField>

            <FormField
              label={copy.fields.clientId.label}
              name="clientId"
              error={form.formState.errors.clientId?.message}
              description={interpolate(copy.fields.clientId.description, { platform })}
            >
              <Input
                {...form.register('clientId')}
                placeholder={copy.fields.clientId.placeholder}
                invalid={Boolean(form.formState.errors.clientId)}
                autoComplete="off"
              />
            </FormField>

            <FormField
              label={copy.fields.clientSecret.label}
              name="clientSecret"
              error={form.formState.errors.clientSecret?.message}
              description={interpolate(copy.fields.clientSecret.description, { platform })}
            >
              <Input
                {...form.register('clientSecret')}
                type="password"
                placeholder={copy.fields.clientSecret.placeholder}
                invalid={Boolean(form.formState.errors.clientSecret)}
                autoComplete="off"
              />
            </FormField>
          </>
        ) : null}

        {stepIndex === 1 ? (
          <>
            <Alert tone="info" title={copy.environmentInfo.title}>
              {interpolate(copy.environmentInfo.body, { platform })}
            </Alert>
            <FormField
              label={copy.fields.environment}
              name="environment"
              error={form.formState.errors.environment?.message}
            >
              <Select
                {...form.register('environment')}
                invalid={Boolean(form.formState.errors.environment)}
              >
                <option value="sandbox">{copy.environments.sandbox}</option>
                <option value="production">{copy.environments.production}</option>
              </Select>
            </FormField>
          </>
        ) : null}

        {stepIndex === 2 ? (
          <>
            {/* The explanation of barcode linking only applies while a catalogue is
                used; under "None" the fieldset's own notice says what changes. */}
            {catalogueMode === 'linked' ? (
              <Alert tone="info" title={copy.catalogueInfo.title}>
                {interpolate(copy.catalogueInfo.body, { platform })}
              </Alert>
            ) : null}
            <CatalogueModeFieldset
              value={catalogueMode}
              disabled={false}
              onChange={(next) => {
                catalogueModeTouched.current = true;
                form.setValue('catalogueMode', next, { shouldDirty: true });
              }}
            >
              <FormField
                label={copy.fields.catalogue.label}
                name="masterCatalogConnectionId"
                error={form.formState.errors.masterCatalogConnectionId?.message}
                description={copy.fields.catalogue.description}
              >
                {connectionsQuery.isLoading ? (
                  <Select disabled>
                    <option>{copy.fields.catalogue.loading}</option>
                  </Select>
                ) : connectionsQuery.error ? (
                  <Select disabled>
                    <option>{copy.fields.catalogue.failed}</option>
                  </Select>
                ) : (
                  <Select
                    {...form.register('masterCatalogConnectionId')}
                    invalid={Boolean(form.formState.errors.masterCatalogConnectionId)}
                  >
                    <option value="">{copy.none}</option>
                    {productMasterConnections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
            </CatalogueModeFieldset>
          </>
        ) : null}

        {stepIndex === SALES_DOCUMENTS_STEP ? (
          <DeliveryWizardStep
            value={deliveryValue}
            suggestions={suggestions}
            onChange={(next) =>
              form.setValue('deliveryOnDocuments', next, { shouldDirty: true })
            }
          />
        ) : null}

        {stepIndex === ORDER_HISTORY_STEP ? (
          <OrderSyncStartField
            value={values.orderSyncStart ?? ORDER_SYNC_START_DEFAULT_VALUE}
            onChange={(next) =>
              form.setValue('orderSyncStart', next, { shouldDirty: true, shouldValidate: true })
            }
            supportedModes={orderSyncStartModes}
            windowImport={orderWindowImport}
            error={form.formState.errors.orderSyncStart?.from?.message}
          />
        ) : null}

        {stepIndex === REVIEW_STEP ? (
          <>
            <dl className="wizard-review-list">
              <dt>{copy.review.name}</dt>
              <dd>{values.name || copy.review.empty}</dd>
              <dt>{copy.fields.clientId.label}</dt>
              <dd className="mono-text">{values.clientId || copy.review.empty}</dd>
              <dt>{copy.fields.clientSecret.label}</dt>
              <dd className="mono-text">
                {values.clientSecret ? maskSecret(values.clientSecret) : copy.review.empty}
              </dd>
              <dt>{copy.fields.environment}</dt>
              <dd>
                {values.environment === 'production'
                  ? copy.environments.production
                  : copy.environments.sandbox}
              </dd>
              <dt>{copy.steps.productCatalogue}</dt>
              <dd>
                {catalogueMode === 'none'
                  ? copy.review.noCatalogue
                  : selectedCatalog
                    ? selectedCatalog.name
                    : copy.none}
              </dd>
              {reauthConnectionId ? null : (
                <>
                  <dt>{copy.review.delivery}</dt>
                  <dd>{deliverySummary}</dd>
                  <dt>{orderStartCopy.review.label}</dt>
                  <dd>
                    {describeOrderSyncStart(values.orderSyncStart, orderStartCopy.review, format.date)}
                  </dd>
                </>
              )}
            </dl>
            <p className="muted-text panel-copy">
              {renderRich(
                copy.review.redirectNote,
                { ...strong, uri: (text) => <span className="mono-text">{text}</span> },
                { platform, redirectUri },
              )}
            </p>
          </>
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
            {stepIndex < STEP_COUNT - 1 ? (
              <Button key="next" type="button" onClick={() => void goNext()}>
                {copy.next}
              </Button>
            ) : (
              <Button key="submit" type="submit" disabled={startOAuth.isPending}>
                {startOAuth.isPending ? copy.connecting : interpolate(copy.connect, { platform })}
              </Button>
            )}
          </div>
        </div>
      </form>
    </WizardLayout>
  );
}
