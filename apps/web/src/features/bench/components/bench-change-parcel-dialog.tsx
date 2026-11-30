/**
 * Change size (#3655)
 *
 * Lets the packer holding the box correct the parcel a label was bought for.
 * PARCEL DATA ONLY: a size, a box in cm and kg, or a weight. There is no
 * address, recipient or carrier input, and none may be added - the server
 * derives all three (#3654).
 *
 * One click sends one request. The confirm sentence is on screen the whole
 * time rather than behind a second step, and the submit is disabled while the
 * request is in flight, with a ref guard for the frame before React re-renders.
 * A refusal keeps the dialog open and the old label in place; success and
 * `cancelled-not-replaced` (confirmed or in-doubt void) are handed to the
 * caller, which owns the card. Any other failure says only that it did not go
 * through: it cannot know whether the old label was cancelled, so it does not
 * claim either answer.
 *
 * @module apps/web/src/features/bench/components
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo, useRef, useState, type ReactElement } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { useMessages, type Messages, type ResolvedCopy } from '../../../shared/i18n';
import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../../../shared/ui/dialog';
import { FormField } from '../../../shared/ui/form-field';
import { Input } from '../../../shared/ui/input';
import { RadioCardGroup } from '../../../shared/ui/radio-card-group';
import { SegmentedControl } from '../../../shared/ui/segmented-control';
import { interpolate } from '../../../shared/i18n/interpolate';
import {
  LOCKER_TEMPLATE_DIMENSIONS_CM,
  LOCKER_TEMPLATE_GABARYT,
  isLockerTemplate,
} from '../../shipments';
import type { BenchLabelReplaceResult } from '../api/bench-parcel.types';
import { useBenchReplaceLabelMutation } from '../hooks/use-bench-replace-label-mutation';
import {
  MAX_SIDE_CM,
  MAX_WEIGHT_KG,
  toReplaceInput,
  type ChangeSizeFormValues,
  type ChangeSizeMode,
} from '../lib/bench-label-replace';

type ChangeSizeCopy = ResolvedCopy<Messages['bench']>['parcel']['changeSize'];

const positive = (copy: ChangeSizeCopy, max: number) =>
  z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      const n = Number(value.replace(',', '.'));
      if (value === '' || !Number.isFinite(n) || n <= 0) {
        ctx.addIssue({ code: 'custom', message: copy.required });
      } else if (n > max) {
        ctx.addIssue({ code: 'custom', message: copy.tooLarge });
      }
    });

function createChangeSizeSchema(copy: ChangeSizeCopy) {
  return z
    .object({
      mode: z.enum(['template', 'box', 'weight']),
      template: z.string(),
      lengthCm: z.string(),
      widthCm: z.string(),
      heightCm: z.string(),
      weightKg: z.string(),
    })
    .superRefine((values, ctx) => {
      const check = (
        field: 'template' | 'lengthCm' | 'widthCm' | 'heightCm' | 'weightKg',
        rule: z.ZodTypeAny
      ): void => {
        const parsed = rule.safeParse(values[field]);
        if (!parsed.success) {
          ctx.addIssue({ code: 'custom', path: [field], message: parsed.error.issues[0].message });
        }
      };
      if (values.mode === 'template') {
        if (values.template === '') {
          ctx.addIssue({ code: 'custom', path: ['template'], message: copy.pickTemplate });
        }
        return;
      }
      if (values.mode === 'box') {
        check('lengthCm', positive(copy, MAX_SIDE_CM));
        check('widthCm', positive(copy, MAX_SIDE_CM));
        check('heightCm', positive(copy, MAX_SIDE_CM));
      }
      check('weightKg', positive(copy, MAX_WEIGHT_KG));
    });
}

function refusalCopy(copy: ChangeSizeCopy, reason: string): string | undefined {
  const byReason: Record<string, string> = {
    'cannot-cancel': copy.refusedCannotCancel,
    'adapter-unresolved': copy.refusedAdapterUnresolved,
    'already-handed-over': copy.refusedAlreadyHandedOver,
    'parcel-completed': copy.refusedParcelCompleted,
    'no-label': copy.refusedNoLabel,
    'recipient-unavailable': copy.refusedRecipientUnavailable,
    'parcel-size-unknown': copy.refusedParcelSizeUnknown,
    'replace-in-progress': copy.refusedReplaceInProgress,
  };
  return byReason[reason];
}

export interface BenchChangeParcelDialogProps {
  readonly workId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Size codes the carrier offers; empty hides the "Pick a size" mode. */
  readonly templates: readonly string[];
  /** The size the current label was bought in (#4336): marked "current" in the cards. */
  readonly currentTemplate?: string | null;
  /** The current label's tracking number, named in the notice. */
  readonly currentTracking?: string | null;
  /** Called for `replaced` and `cancelled-not-replaced`; the dialog is closed by the caller. */
  readonly onResolved: (result: BenchLabelReplaceResult) => void;
}

const DEFAULTS: ChangeSizeFormValues = {
  mode: 'box',
  template: '',
  lengthCm: '',
  widthCm: '',
  heightCm: '',
  weightKg: '',
};

export function BenchChangeParcelDialog({
  workId,
  open,
  onOpenChange,
  templates,
  currentTemplate = null,
  currentTracking = null,
  onResolved,
}: BenchChangeParcelDialogProps): ReactElement {
  const copy = useMessages('bench').parcel.changeSize;
  const schema = useMemo(() => createChangeSizeSchema(copy), [copy]);
  const mutation = useBenchReplaceLabelMutation();
  const inFlight = useRef(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<ChangeSizeFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { ...DEFAULTS, mode: templates.length > 0 ? 'template' : 'box' },
  });
  const mode = watch('mode');
  const template = watch('template');
  const submitted = errors.template !== undefined;
  const pending = mutation.isPending;

  const modes: ReadonlyArray<{ id: ChangeSizeMode; label: string }> = [
    ...(templates.length > 0
      ? [{ id: 'template' as const, label: copy.modeTemplate }]
      : []),
    { id: 'box', label: copy.modeBox },
    { id: 'weight', label: copy.modeWeight },
  ];

  const submit = handleSubmit((values) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefusal(null);
    setFailed(false);
    mutation.mutate(
      { workId, input: toReplaceInput(values) },
      {
        onSuccess: (result) => {
          if (result.outcome === 'refused') {
            setRefusal(refusalCopy(copy, result.reason ?? '') ?? copy.refusedUnknown);
            return;
          }
          reset();
          onResolved(result);
        },
        onError: () => {
          setFailed(true);
        },
        onSettled: () => {
          inFlight.current = false;
        },
      }
    );
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="bench-change-size" data-testid="bench-change-size">
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>

        <form
          onSubmit={(event) => {
            void submit(event);
          }}
          noValidate
          className="bench-change-size__form"
        >
          <fieldset className="bench-change-size__modes" disabled={pending}>
            <legend>{copy.modeLegend}</legend>
            <SegmentedControl
              aria-label={copy.modeLegend}
              value={mode}
              onChange={(next) => {
                setValue('mode', next);
              }}
              options={modes.map((option) => ({ value: option.id, label: option.label }))}
            />
          </fieldset>

          {mode === 'template' ? (
            <div className="bench-change-size__sizes">
              <RadioCardGroup
                name="template"
                aria-label={copy.templateLabel}
                value={template === '' ? null : template}
                disabled={pending}
                onChange={(code) => {
                  setValue('template', code, { shouldValidate: refusal !== null || submitted });
                }}
                options={templates.map((code) => ({
                  value: code,
                  title: isLockerTemplate(code) ? LOCKER_TEMPLATE_GABARYT[code] : code,
                  description: isLockerTemplate(code)
                    ? `${LOCKER_TEMPLATE_DIMENSIONS_CM[code]} cm`
                    : undefined,
                  footer: code === currentTemplate ? copy.currentSize : undefined,
                }))}
              />
              {errors.template?.message ? (
                <p className="bench-change-size__error" role="alert">
                  {errors.template.message}
                </p>
              ) : null}
            </div>
          ) : null}

          {mode === 'box' ? (
            <>
              <FormField label={copy.lengthLabel} name="lengthCm" error={errors.lengthCm?.message}>
                <Input inputMode="decimal" className="bench-change-size__control" {...register('lengthCm')} />
              </FormField>
              <FormField label={copy.widthLabel} name="widthCm" error={errors.widthCm?.message}>
                <Input inputMode="decimal" className="bench-change-size__control" {...register('widthCm')} />
              </FormField>
              <FormField label={copy.heightLabel} name="heightCm" error={errors.heightCm?.message}>
                <Input inputMode="decimal" className="bench-change-size__control" {...register('heightCm')} />
              </FormField>
            </>
          ) : null}

          {mode === 'box' || mode === 'weight' ? (
            <FormField label={copy.weightKgLabel} name="weightKg" error={errors.weightKg?.message}>
              <Input inputMode="decimal" className="bench-change-size__control" {...register('weightKg')} />
            </FormField>
          ) : null}

          <p className="bench-change-size__notice">
            {currentTracking === null
              ? copy.confirmNotice
              : interpolate(copy.confirmNoticeTracking, { tracking: currentTracking })}
          </p>

          {refusal === null ? null : (
            <Alert tone="warning" data-testid="bench-change-size-refusal">
              {refusal}
            </Alert>
          )}
          {failed ? <Alert tone="error">{copy.failed}</Alert> : null}

          <DialogFooter>
            <Button
              type="button"
              tone="secondary"
              disabled={pending}
              className="bench-change-size__action"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {copy.cancelAction}
            </Button>
            <Button type="submit" tone="primary" disabled={pending} className="bench-change-size__action">
              {pending ? copy.pendingAction : refusal === null ? copy.confirmAction : copy.retryAction}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
