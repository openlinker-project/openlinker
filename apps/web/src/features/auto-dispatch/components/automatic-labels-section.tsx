/**
 * Automatic shipping labels section (#2729 backend, #3572 screen)
 *
 * The one place an operator turns automatic labels on, says WHEN the label is
 * bought, sets the parcel defaults, tries them on recent orders and reads back
 * what was refused. Mounted on the OpenLinker OMS status page, because the OMS
 * is the connection that holds the work and its detail page has no Edit form
 * ("Managed from Packing settings").
 *
 * ## A role that cannot read the settings sees no form
 *
 * The API answers `config: {}` to every role but the admin (and the demo
 * viewer). Rendering a form from that would state "off, on acceptance, no
 * weight" as if it were saved, so the form and the preview are left out and the
 * section says why. Refusals and the preview are admin and operator reads.
 *
 * ## Preview runs the draft, not the saved value
 *
 * What is previewed is what Save would write: the form values, validated by the
 * same schema. An invalid form cannot be previewed, and a result stops showing
 * the moment the form differs from what it was computed for.
 *
 * ## A change made elsewhere keeps what is being typed
 *
 * The page above can switch the labels off while this form is being edited. The
 * stored values are taken over field by field, and a field the operator has
 * changed keeps their value.
 *
 * @module apps/web/src/features/auto-dispatch/components
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Controller, useForm } from 'react-hook-form';

import { Alert, Button } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { useMessages } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { useConnectionQuery } from '../../connections';
import { ParcelProfileForm } from '../../mappings';
import type { AutoDispatchPreview } from '../api/auto-dispatch.types';
import { AutoDispatchTriggerValues } from '../api/auto-dispatch.types';
import { useAutoDispatchPreviewMutation } from '../hooks/use-auto-dispatch-preview-mutation';
import { useSaveAutoDispatchMutation } from '../hooks/use-save-auto-dispatch-mutation';
import {
  hasUnrecognisedTrigger,
  readAutoDispatchForm,
  toAutoDispatchSettings,
  toPreviewRequest,
} from '../lib/auto-dispatch-config';
import {
  automaticLabelsSchema,
  type AutomaticLabelsFormValues,
  type AutomaticLabelsSubmission,
} from './automatic-labels.schema';
import { AutoDispatchPreviewPanel } from './auto-dispatch-preview';
import { AutoDispatchRefusals } from './auto-dispatch-refusals';

const PREVIEW_LIMIT = 10;
const FORM_FIELDS = ['enabled', 'trigger', 'parcel'] as const;

export interface AutomaticLabelsSectionProps {
  /** The connection that does the packing (the OpenLinker OMS). */
  readonly connectionId: string;
  readonly canWrite: boolean;
  /** Whether a write control is shown at all (a read-only role in demo mode still sees it, disabled). */
  readonly writeVisible: boolean;
  readonly demoReadOnly: boolean;
  /** The API returns this role the connection's config (the admin, the demo viewer). */
  readonly settingsReadable: boolean;
  /** This role may read the refusals and the preview (admin and operator). */
  readonly reportsReadable: boolean;
  /** Opens the Shipping step, where a delivery method gets a parcel of its own. */
  readonly onOpenShippingStep: () => void;
}

function Shell(props: { readonly children: ReactNode }): ReactElement {
  return (
    <section className="panel oms-onboarding__panel" data-testid="automatic-labels">
      {props.children}
    </section>
  );
}

export function AutomaticLabelsSection(props: AutomaticLabelsSectionProps): ReactElement {
  const copy = useMessages('auto-dispatch');

  if (!props.settingsReadable) {
    return (
      <Shell>
        <h2 className="oms-onboarding__panel-title">{copy.section.title}</h2>
        <p className="auto-dispatch__help" data-testid="automatic-labels-hidden">
          {copy.section.settingsHidden}
        </p>
        {props.reportsReadable ? <AutoDispatchRefusals connectionId={props.connectionId} /> : null}
      </Shell>
    );
  }

  return <LoadedSection {...props} />;
}

function LoadedSection(props: AutomaticLabelsSectionProps): ReactElement {
  const copy = useMessages('auto-dispatch');
  const connectionQuery = useConnectionQuery(props.connectionId);
  const connection = connectionQuery.data;

  if (connectionQuery.isLoading) {
    return (
      <Shell>
        <h2 className="oms-onboarding__panel-title">{copy.section.title}</h2>
        <p className="auto-dispatch__help" aria-live="polite">
          {copy.section.loading}
        </p>
      </Shell>
    );
  }

  // A failed background refresh keeps the form, with what was typed on it.
  if (connection === undefined) {
    return (
      <Shell>
        <h2 className="oms-onboarding__panel-title">{copy.section.title}</h2>
        <Alert
          tone="error"
          title={copy.section.loadFailedTitle}
          action={
            <Button tone="secondary" onClick={() => void connectionQuery.refetch()}>
              {copy.section.retry}
            </Button>
          }
        >
          {describeApiError(connectionQuery.error, 'auto-dispatch')}
        </Alert>
      </Shell>
    );
  }

  return <LabelsForm {...props} config={connection.config} />;
}

interface LabelsFormProps extends AutomaticLabelsSectionProps {
  readonly config: Record<string, unknown>;
}

function LabelsForm(props: LabelsFormProps): ReactElement {
  const copy = useMessages('auto-dispatch');
  const { showToast } = useToast();
  const save = useSaveAutoDispatchMutation();
  const preview = useAutoDispatchPreviewMutation();
  const [previewed, setPreviewed] = useState<{
    readonly result: AutoDispatchPreview | null;
    readonly parcelKey: string;
  } | null>(null);

  const stored = readAutoDispatchForm(props.config);
  const form = useForm<AutomaticLabelsFormValues, undefined, AutomaticLabelsSubmission>({
    defaultValues: stored,
    resolver: zodResolver(automaticLabelsSchema),
  });
  const { isDirty, errors } = form.formState;

  const storedKey = JSON.stringify(stored);
  const lastStored = useRef(stored);
  useEffect(() => {
    const current = form.getValues();
    const edited = FORM_FIELDS.filter(
      (field) => JSON.stringify(current[field]) !== JSON.stringify(lastStored.current[field])
    );
    lastStored.current = stored;
    form.reset(stored);
    // Not `keepDirtyValues`: it also makes the kept values the new defaults, so
    // the form reads as saved and Save goes dead.
    for (const field of edited) form.setValue(field, current[field], { shouldDirty: true });
    // `storedKey` is the derived dependency; `stored` is a new object every render.
  }, [storedKey]);

  const readOnly = !props.canWrite;
  const parcel = form.watch('parcel');
  const parcelKey = JSON.stringify(parcel);
  const weightEmpty = parcel.draft.weightKg.trim() === '';
  const disabledTitle = props.demoReadOnly ? demoReadOnlyActionMessage() : undefined;

  const onSubmit = form.handleSubmit(async (submission) => {
    try {
      await save.mutateAsync({
        connectionId: props.connectionId,
        settings: toAutoDispatchSettings(submission),
      });
      form.reset(submission);
      showToast({ tone: 'success', title: copy.section.title, description: copy.section.saved });
    } catch {
      // The Alert at the top of the form holds the reason; it is far above the
      // button, so the toast says at the point of action that nothing was saved.
      showToast({
        tone: 'error',
        title: copy.section.saveFailedTitle,
        description: copy.section.saveFailedHint,
      });
    }
  });

  const runPreview = async (): Promise<void> => {
    if (!(await form.trigger('parcel'))) return;
    const values = form.getValues();
    try {
      const result = await preview.mutateAsync({
        connectionId: props.connectionId,
        draft: toPreviewRequest(toAutoDispatchSettings(values), PREVIEW_LIMIT),
      });
      setPreviewed({ result, parcelKey: JSON.stringify(values.parcel) });
    } catch {
      // Shown by the preview panel from `preview.error`.
    }
  };

  return (
    <Shell>
      <div className="oms-onboarding__panel-head">
        <h2 className="oms-onboarding__panel-title">{copy.section.title}</h2>
        <p className="oms-onboarding__why">{copy.section.intro}</p>
      </div>

      {readOnly ? (
        <Alert tone="info" title={copy.section.title}>
          {copy.section.readOnly}
        </Alert>
      ) : null}

      <form onSubmit={(event) => void onSubmit(event)} noValidate className="auto-dispatch__form">
        {save.error ? (
          <Alert tone="error" title={copy.section.saveFailedTitle}>
            {describeApiError(save.error, 'auto-dispatch')}
          </Alert>
        ) : null}

        {hasUnrecognisedTrigger(props.config) ? (
          <Alert tone="warning" title={copy.section.triggerLegend}>
            {copy.section.unrecognisedTrigger}
          </Alert>
        ) : null}

        <label className="rate-limit-section__toggle">
          <input type="checkbox" disabled={readOnly} {...form.register('enabled')} />
          <span>{copy.section.enabled}</span>
        </label>

        <fieldset className="auto-dispatch__fieldset" disabled={readOnly}>
          <legend className="auto-dispatch__legend">{copy.section.triggerLegend}</legend>
          {AutoDispatchTriggerValues.map((trigger) => (
            <label className="auto-dispatch__radio" key={trigger}>
              <input type="radio" value={trigger} {...form.register('trigger')} />
              <span>
                <span className="auto-dispatch__radio-label">{copy.triggers[trigger].label}</span>
                <span className="auto-dispatch__help">{copy.triggers[trigger].description}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <fieldset className="auto-dispatch__fieldset" disabled={readOnly}>
          <legend className="auto-dispatch__legend">{copy.parcel.legend}</legend>
          <p className="auto-dispatch__help">{copy.parcel.help}</p>

          <Controller
            control={form.control}
            name="parcel"
            render={({ field }) => (
              <ParcelProfileForm
                draft={field.value.draft}
                customTemplate={field.value.customTemplate}
                namePrefix="automaticLabels"
                weightDescription={copy.parcel.weightHelp}
                disabled={readOnly}
                onChange={(draft, customTemplate) => field.onChange({ draft, customTemplate })}
              />
            )}
          />
          {errors.parcel?.message !== undefined || errors.parcel?.root?.message !== undefined ? (
            <p className="error-message" role="alert" data-testid="auto-dispatch-parcel-error">
              {errors.parcel.message ?? errors.parcel.root?.message}
            </p>
          ) : null}
          {weightEmpty ? (
            <p className="auto-dispatch__note" data-testid="auto-dispatch-weight-note">
              {copy.parcel.weightEmptyNote}
            </p>
          ) : null}
          <p className="auto-dispatch__help">
            {copy.parcel.perMethod}{' '}
            <Button
              type="button"
              tone="ghost"
              className="button--sm"
              data-testid="btn-auto-dispatch-per-method"
              onClick={props.onOpenShippingStep}
            >
              {copy.parcel.perMethodLink}
            </Button>
          </p>
        </fieldset>

        {props.writeVisible ? (
          <div className="oms-onboarding__actions">
            <Button
              type="submit"
              tone="primary"
              data-testid="btn-auto-dispatch-save"
              disabled={readOnly || save.isPending || !isDirty}
              title={disabledTitle}
            >
              {save.isPending ? copy.section.saving : copy.section.save}
            </Button>
            <Button
              type="button"
              tone="ghost"
              disabled={readOnly || save.isPending || !isDirty}
              onClick={() => form.reset(readAutoDispatchForm(props.config))}
            >
              {copy.section.revert}
            </Button>
          </div>
        ) : null}
      </form>

      {props.reportsReadable ? (
        <>
          <AutoDispatchPreviewPanel
            onRun={() => void runPreview()}
            running={preview.isPending}
            stale={previewed !== null && previewed.parcelKey !== parcelKey}
            error={preview.error}
            result={previewed === null ? undefined : previewed.result}
          />
          <AutoDispatchRefusals connectionId={props.connectionId} />
        </>
      ) : null}
    </Shell>
  );
}
