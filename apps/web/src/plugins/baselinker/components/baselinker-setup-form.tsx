/**
 * Base Setup Form
 *
 * Guided wizard for a Base (BaseLinker) catalogue connection. Steps:
 *   1. Account - name and API token
 *   2. Catalogue - catalogue, price group, language and warehouse, picked by name,
 *      how variant names are read, and whether stock is followed
 *   3. Review & connect
 *
 * Leaving step 1 reads the account's catalogues with the pasted token, so a wrong
 * token is named there, before anything is saved. Picking a catalogue pre-selects
 * its own default price group and language, and the sum of its warehouses. Stock is
 * followed (`InventoryMaster`) only when the operator ticks it. The connection test runs straight after
 * the create and shows its answer on the created screen.
 *
 * @module plugins/baselinker/components
 */
import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type Path } from 'react-hook-form';
import { Link } from 'react-router-dom';
import {
  Alert,
  BackLink,
  Button,
  FormErrorSummary,
  FormField,
  Input,
  Select,
  SetupStepper,
} from '@openlinker/ui';
import {
  useLoadBaselinkerCataloguesMutation,
  type BaselinkerCatalogue,
} from '../../../features/baselinker';
import {
  WizardCreatedScreen,
  describeConnectionTestFailure,
  useCreateConnectionMutation,
  useTestConnectionMutation,
  type ConnectionTestResult,
} from '../../../features/connections';
import { captureDemoEvent } from '../../../features/demo';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, renderRich, useFormat } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { WizardLayout } from '../../../shared/ui/wizard-layout';
import { languageLabel, priceGroupLabel } from '../baselinker-options';
import {
  BASELINKER_PLATFORM_TYPE,
  BASELINKER_SETUP_DEFAULT_VALUES,
  baselinkerSetupSchema,
  readVariantAxes,
  toCreateConnectionInput,
  type BaselinkerSetupFormSubmission,
  type BaselinkerSetupFormValues,
} from '../baselinker-setup.schema';
import { useBaselinkerMessages } from '../messages';

// Analytics step names, kept in English so events stay comparable across languages.
const STEP_EVENT_IDS = ['Account', 'Catalogue', 'Review & connect'] as const;

const STEP_FIELDS: ReadonlyArray<ReadonlyArray<Path<BaselinkerSetupFormValues>>> = [
  ['name', 'token'],
  [
    'inventoryId',
    'priceGroupId',
    'language',
    'variantAxes',
    'variantSeparator',
    'warehouseId',
    'followStock',
  ],
  [],
];

const LAST_STEP = STEP_FIELDS.length - 1;

export function BaselinkerSetupForm(): ReactElement {
  const copy = useBaselinkerMessages().setupForm;
  const format = useFormat();
  const stepLabels = [copy.steps.account, copy.steps.catalogue, copy.steps.review];
  const loadCatalogues = useLoadBaselinkerCataloguesMutation();
  const createConnection = useCreateConnectionMutation();
  const testConnection = useTestConnectionMutation();
  const { showToast } = useToast();
  const form = useForm<BaselinkerSetupFormValues, undefined, BaselinkerSetupFormSubmission>({
    defaultValues: BASELINKER_SETUP_DEFAULT_VALUES,
    resolver: zodResolver(baselinkerSetupSchema),
    mode: 'onBlur',
  });

  const [catalogues, setCatalogues] = useState<readonly BaselinkerCatalogue[] | null>(null);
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

  const values = form.watch();
  const errors = form.formState.errors;
  const validationMessages = Object.values(errors).flatMap((fieldError) =>
    fieldError?.message ? [String(fieldError.message)] : []
  );
  const catalogue = catalogues?.find((option) => option.id === values.inventoryId);
  const priceGroup = catalogue?.priceGroups.find((option) => option.id === values.priceGroupId);
  const warehouse = catalogue?.warehouses.find((option) => option.id === values.warehouseId);

  function selectCatalogue(option: BaselinkerCatalogue | undefined): void {
    const groups = option?.priceGroups ?? [];
    const defaultGroup =
      groups.find((group) => group.id === option?.defaultPriceGroupId) ?? groups[0];
    form.setValue('inventoryId', option?.id ?? '', { shouldValidate: true });
    form.setValue('priceGroupId', defaultGroup?.id ?? '', { shouldValidate: true });
    form.setValue('language', option?.defaultLanguage ?? option?.languages[0] ?? '');
    form.setValue('warehouseId', '');
  }

  /** Whether the account behind the token has a catalogue to pick from. */
  async function readAccount(): Promise<boolean> {
    setCatalogues(null);
    try {
      const options = await loadCatalogues.mutateAsync(form.getValues('token').trim());
      setCatalogues(options);
      const current = options.find((option) => option.id === form.getValues('inventoryId'));
      if (!current?.priceGroups.some((group) => group.id === form.getValues('priceGroupId'))) {
        selectCatalogue(current ?? options[0]);
      }
      return options.length > 0;
    } catch {
      // surfaced via loadCatalogues.error
      return false;
    }
  }

  async function goNext(): Promise<void> {
    if (loadCatalogues.isPending) return;
    if (!(await form.trigger([...STEP_FIELDS[stepIndex]]))) return;
    if (stepIndex === 0 && !(await readAccount())) return;
    setCompletedSteps((prev) => new Set(prev).add(stepIndex));
    captureDemoEvent('demo_connection_wizard_step_advanced', {
      platform: BASELINKER_PLATFORM_TYPE,
      step: STEP_EVENT_IDS[stepIndex],
    });
    setStepIndex((i) => Math.min(i + 1, LAST_STEP));
  }

  function goBack(): void {
    setStepIndex((i) => Math.max(i - 1, 0));
  }

  // A submit before the last step is Enter in a field, or the click that
  // advanced to the last step landing on the Create button that replaced Next.
  // Either way it means "Next", never "Create" (the review step must be seen).
  function handleFormSubmit(event: FormEvent<HTMLFormElement>): void {
    if (stepIndex < LAST_STEP) {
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

  const onSubmit = form.handleSubmit(async (submission) => {
    try {
      const result = await createConnection.mutateAsync(toCreateConnectionInput(submission));
      form.reset(submission, { keepValues: true, keepDirty: false });
      showToast({
        tone: 'success',
        title: copy.createdTitle,
        description: interpolate(copy.createdDescription, { name: result.name }),
      });
      setCreated({ id: result.id, name: result.name });
      void runTest(result.id);
    } catch {
      return;
    }
  });

  if (created) {
    return (
      <WizardLayout
        stepper={
          <SetupStepper
            steps={stepLabels}
            currentStep={LAST_STEP}
            completedSteps={new Set(stepLabels.map((_, index) => index))}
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
              {testResult.success ? null : <p>{describeConnectionTestFailure(testResult)}</p>}
              {testResult.success && typeof testResult.latencyMs === 'number'
                ? interpolate(copy.test.latency, { ms: format.number(testResult.latencyMs) })
                : null}
            </Alert>
          ) : null}
          {testConnection.error ? (
            <Alert tone="error" title={copy.test.error}>
              {describeApiError(testConnection.error, 'baselinker')}
            </Alert>
          ) : null}
          <Alert tone="info" title={copy.firstSync.title}>
            {renderRich(copy.firstSync.body, {
              link: (text) => (
                <Link className="link" to="/products">
                  {text}
                </Link>
              ),
            })}
          </Alert>
        </WizardCreatedScreen>
      </WizardLayout>
    );
  }

  return (
    <WizardLayout
      stepper={
        <SetupStepper steps={stepLabels} currentStep={stepIndex} completedSteps={completedSteps} />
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
            {loadCatalogues.error ? (
              <Alert tone="error" title={copy.readError}>
                {describeApiError(loadCatalogues.error, 'baselinker')}
              </Alert>
            ) : null}
            {catalogues?.length === 0 ? (
              <Alert tone="warning" title={copy.noCatalogue.title}>
                {copy.noCatalogue.body}
              </Alert>
            ) : null}

            <FormField label={copy.fields.name.label} name="name" error={errors.name?.message}>
              <Input
                {...form.register('name')}
                placeholder={copy.fields.name.placeholder}
                invalid={Boolean(errors.name)}
              />
            </FormField>

            <FormField
              label={copy.fields.token.label}
              name="token"
              error={errors.token?.message}
              description={copy.fields.token.description}
            >
              <Input
                {...form.register('token')}
                type="password"
                autoComplete="off"
                spellCheck={false}
                invalid={Boolean(errors.token)}
              />
            </FormField>
          </>
        ) : null}

        {stepIndex === 1 ? (
          <>
            <FormField
              label={copy.fields.inventoryId.label}
              name="inventoryId"
              error={errors.inventoryId?.message}
              description={copy.fields.inventoryId.description}
            >
              <Select
                {...form.register('inventoryId', {
                  onChange: (event: { target: { value: string } }) =>
                    selectCatalogue(catalogues?.find((option) => option.id === event.target.value)),
                })}
                invalid={Boolean(errors.inventoryId)}
              >
                {(catalogues ?? []).map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField
              label={copy.fields.priceGroupId.label}
              name="priceGroupId"
              error={errors.priceGroupId?.message}
              description={copy.fields.priceGroupId.description}
            >
              <Select {...form.register('priceGroupId')} invalid={Boolean(errors.priceGroupId)}>
                {(catalogue?.priceGroups ?? []).map((option) => (
                  <option key={option.id} value={option.id}>
                    {priceGroupLabel(option)}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField
              label={copy.fields.language.label}
              name="language"
              error={errors.language?.message}
              description={copy.fields.language.description}
            >
              <Select {...form.register('language')}>
                {(catalogue?.languages ?? []).map((code) => (
                  <option key={code} value={code}>
                    {languageLabel(code)}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField
              label={copy.fields.warehouseId.label}
              name="warehouseId"
              error={errors.warehouseId?.message}
              description={copy.fields.warehouseId.description}
            >
              <Select {...form.register('warehouseId')} invalid={Boolean(errors.warehouseId)}>
                <option value="">{copy.fields.warehouseId.all}</option>
                {(catalogue?.warehouses ?? []).map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </Select>
            </FormField>

            <ul className="capability-list">
              <li className="capability-list__item">
                <label htmlFor="baselinker-follow-stock" className="capability-list__label">
                  <input
                    id="baselinker-follow-stock"
                    type="checkbox"
                    {...form.register('followStock')}
                  />
                  <span className="capability-list__name">{copy.fields.followStock.label}</span>
                </label>
                <p className="capability-list__help muted-text">
                  {copy.fields.followStock.description}
                </p>
              </li>
            </ul>

            <FormField
              label={copy.fields.variantAxes.label}
              name="variantAxes"
              error={errors.variantAxes?.message}
              description={copy.fields.variantAxes.description}
            >
              <Input
                {...form.register('variantAxes')}
                placeholder={copy.fields.variantAxes.placeholder}
                invalid={Boolean(errors.variantAxes)}
              />
            </FormField>

            {readVariantAxes(values.variantAxes).length > 0 ? (
              <FormField
                label={copy.fields.variantSeparator.label}
                name="variantSeparator"
                description={copy.fields.variantSeparator.description}
              >
                <Input {...form.register('variantSeparator')} />
              </FormField>
            ) : null}
          </>
        ) : null}

        {stepIndex === LAST_STEP ? (
          <>
            <dl className="wizard-review-list">
              <dt>{copy.fields.name.label}</dt>
              <dd>{values.name || '-'}</dd>
              <dt>{copy.fields.inventoryId.label}</dt>
              <dd>{catalogue?.name ?? '-'}</dd>
              <dt>{copy.fields.priceGroupId.label}</dt>
              <dd>{priceGroup ? priceGroupLabel(priceGroup) : '-'}</dd>
              <dt>{copy.fields.language.label}</dt>
              <dd>{values.language ? languageLabel(values.language) : '-'}</dd>
              <dt>{copy.fields.variantAxes.label}</dt>
              <dd>{readVariantAxes(values.variantAxes).join(', ') || '-'}</dd>
              <dt>{copy.fields.warehouseId.label}</dt>
              <dd>{warehouse?.name ?? copy.fields.warehouseId.all}</dd>
              <dt>{copy.fields.followStock.label}</dt>
              <dd>
                {values.followStock ? copy.fields.followStock.on : copy.fields.followStock.off}
              </dd>
            </dl>
            <Alert tone="info" title={copy.scope.title}>
              <p>{copy.scope.body}</p>
              <p>{values.followStock ? copy.scope.stockFollowed : copy.scope.stockNotFollowed}</p>
            </Alert>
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
            {stepIndex < LAST_STEP ? (
              <Button
                key="next"
                type="button"
                onClick={() => void goNext()}
                disabled={loadCatalogues.isPending}
              >
                {loadCatalogues.isPending ? copy.reading : copy.next}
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
