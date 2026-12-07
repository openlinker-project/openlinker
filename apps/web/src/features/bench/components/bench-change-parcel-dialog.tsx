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
import { BenchIcon } from './bench-icons';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../../../shared/ui/dialog';
import { FormField } from '../../../shared/ui/form-field';
import { Input } from '../../../shared/ui/input';
import {
  LOCKER_TEMPLATE_DIMENSIONS_CM,
  LOCKER_TEMPLATE_GABARYT,
  isLockerTemplate,
} from '../../shipments';
import type { BenchLabelReplaceResult } from '../api/bench-parcel.types';
import { useBenchReplaceLabelMutation } from '../hooks/use-bench-replace-label-mutation';
import { useShipmentReplaceLabelMutation } from '../hooks/use-shipment-replace-label-mutation';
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

const dimensionsOf = (code: string): string | null =>
  isLockerTemplate(code) ? `${LOCKER_TEMPLATE_DIMENSIONS_CM[code]} cm` : null;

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
  /** The work the box belongs to (the bench's door). Exactly one of `workId` and `shipmentId` is given. */
  readonly workId?: string;
  /** The shipment whose label is replaced (the order page's door). */
  readonly shipmentId?: string;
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
  shipmentId,
  open,
  onOpenChange,
  templates,
  currentTemplate = null,
  currentTracking = null,
  onResolved,
}: BenchChangeParcelDialogProps): ReactElement {
  const copy = useMessages('bench').parcel.changeSize;
  const schema = useMemo(() => createChangeSizeSchema(copy), [copy]);
  const workMutation = useBenchReplaceLabelMutation();
  const shipmentMutation = useShipmentReplaceLabelMutation();
  // One request either way; which door it goes through is the only difference.
  const mutation = shipmentId !== undefined ? shipmentMutation : workMutation;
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
  const noticeParts = copy.confirmNoticeTracking.split('{tracking}');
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
    const options: {
      onSuccess: (result: BenchLabelReplaceResult) => void;
      onError: () => void;
      onSettled: () => void;
    } = {
        onSuccess: (result) => {
          if (result.outcome === 'refused') {
            setRefusal(refusalCopy(copy, result.reason ?? '') ?? copy.refusedUnknown);
            return;
          }
          reset();
          // A size picked in the dialog is named in the answer, as the size bought.
          onResolved(
            result.outcome === 'replaced' && result.keptTemplate === null && values.mode === 'template'
              ? {
                  ...result,
                  keptTemplate: isLockerTemplate(values.template)
                    ? LOCKER_TEMPLATE_GABARYT[values.template]
                    : values.template,
                }
              : result
          );
        },
        onError: () => {
          setFailed(true);
        },
        onSettled: () => {
          inFlight.current = false;
        },
      };
    const input = toReplaceInput(values);
    if (shipmentId !== undefined) shipmentMutation.mutate({ shipmentId, input }, options);
    else if (workId !== undefined) workMutation.mutate({ workId, input }, options);
    else inFlight.current = false;
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="bench-change-size" overlayClassName="bench-change-size__overlay" data-testid="bench-change-size">
        <div className="bench-dialog__head">
          <DialogTitle>{copy.title}</DialogTitle>
          <button
            type="button"
            className="bench-icon-btn"
            disabled={pending}
            aria-label={copy.closeAction}
            onClick={() => {
              onOpenChange(false);
            }}
          >
            <BenchIcon.X size={18} />
          </button>
        </div>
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
            <div role="radiogroup" aria-label={copy.modeLegend} className="bench-hseg">
              {modes.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={mode === option.id}
                  onClick={() => {
                    setValue('mode', option.id);
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          {mode === 'template' ? (
            <div className="bench-change-size__sizes">
              <div role="radiogroup" aria-label={copy.templateLabel} className="bench-sizes">
                {templates.map((code) => (
                  <button
                    key={code}
                    type="button"
                    role="radio"
                    aria-checked={template === code}
                    disabled={pending}
                    className={`bench-size${template === code ? ' is-on' : ''}`}
                    onClick={() => {
                      setValue('template', code, { shouldValidate: refusal !== null || submitted });
                    }}
                  >
                    <b>{isLockerTemplate(code) ? LOCKER_TEMPLATE_GABARYT[code] : code}</b>
                    {dimensionsOf(code) === null ? null : <small>{dimensionsOf(code)}</small>}
                    {code === currentTemplate ? <em>{copy.currentSize}</em> : null}
                  </button>
                ))}
              </div>
              {errors.template?.message ? (
                <p className="bench-change-size__error" role="alert">
                  {errors.template.message}
                </p>
              ) : null}
            </div>
          ) : null}

          {mode === 'box' || mode === 'weight' ? (
            <div className={mode === 'box' ? 'bench-dims' : undefined}>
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
              <FormField label={copy.weightKgLabel} name="weightKg" error={errors.weightKg?.message}>
                <Input inputMode="decimal" className="bench-change-size__control" {...register('weightKg')} />
              </FormField>
            </div>
          ) : null}

          {refusal === null && !failed ? (
          <p className="bench-kiosk">
            <BenchIcon.Alert size={16} />
            <span>
              {currentTracking === null ? (
                copy.confirmNotice
              ) : (
                <>
                  {noticeParts[0]}
                  <code>{currentTracking}</code>
                  {noticeParts[1]}
                </>
              )}
            </span>
          </p>
          ) : null}

          {refusal === null && !failed ? null : (
            <p className="bench-dlg-msg bench-dlg-msg--err" role="alert" data-testid="bench-change-size-refusal">
              <BenchIcon.Alert size={16} />
              <span>{refusal ?? copy.failed}</span>
            </p>
          )}

          <div className="bench-dialog__foot">
            <button
              type="button"
              className="bench-btn bench-btn--ghost"
              disabled={pending}
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {copy.cancelAction}
            </button>
            <button type="submit" className="bench-btn bench-btn--primary" disabled={pending}>
              {pending ? copy.pendingAction : refusal === null && !failed ? copy.confirmAction : copy.retryAction}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
