/**
 * "Kroki pakowania" on the product page (#4363)
 *
 * The office writes the steps once per product (and, where a variant needs
 * different ones, per variant); every pack bench shows them under the product and
 * refuses a scan until each is ticked. An ordered list: add, edit, remove, move up
 * or down. Saving replaces the whole list. A variant's non-empty list overrides the
 * product's; clearing it removes the override.
 *
 * @module features/products/components
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState, type ReactElement } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';

import { useMessages } from '../../../shared/i18n';
import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import { DetailSection } from '../../../shared/ui/detail-section';
import { Input } from '../../../shared/ui/input';
import { usePackingStepsQuery, useSetPackingStepsMutation } from '../hooks/use-packing-steps';
import {
  PACKING_STEPS_MAX,
  packingStepsSchema,
  type PackingStepsFormSubmission,
  type PackingStepsFormValues,
} from './packing-steps.schema';

export interface PackingStepsSectionProps {
  readonly productId: string;
  /** Present when editing one variant's own override. */
  readonly variantId?: string;
  readonly canWrite: boolean;
}

export function PackingStepsSection({
  productId,
  variantId,
  canWrite,
}: PackingStepsSectionProps): ReactElement {
  const copy = useMessages('products').packingSteps;
  const query = usePackingStepsQuery(productId, variantId);
  const save = useSetPackingStepsMutation(productId, variantId);
  const [saved, setSaved] = useState(false);
  const form = useForm<PackingStepsFormValues, unknown, PackingStepsFormSubmission>({
    resolver: zodResolver(packingStepsSchema),
    defaultValues: { steps: [] },
  });
  const { fields, append, remove, move } = useFieldArray({ control: form.control, name: 'steps' });

  useEffect(() => {
    if (query.data !== undefined) form.reset({ steps: query.data.steps });
  }, [query.data, form]);

  const submit = form.handleSubmit((values) => {
    setSaved(false);
    save.mutate(values.steps, {
      onSuccess: () => {
        setSaved(true);
      },
    });
  });

  const errors = form.formState.errors;
  return (
    <DetailSection title={variantId === undefined ? copy.title : copy.variantTitle} data-testid="packing-steps-section">
      <form noValidate onSubmit={(event) => void submit(event)} className="packing-steps">
        <p className="packing-steps__hint">{copy.hint}</p>
        {query.isError ? <Alert tone="error">{copy.loadFailed}</Alert> : null}
        {fields.length === 0 && !query.isPending ? (
          <p className="packing-steps__empty">{copy.empty}</p>
        ) : null}
        <ol className="packing-steps__list">
          {fields.map((field, index) => (
            <li key={field.id} className="packing-steps__row">
              <span className="packing-steps__n">{index + 1}</span>
              <Input
                aria-label={`${copy.step} ${String(index + 1)}`}
                disabled={!canWrite}
                aria-invalid={errors.steps?.[index]?.text !== undefined}
                {...form.register(`steps.${String(index)}.text` as `steps.${number}.text`)}
              />
              {canWrite ? (
                <span className="packing-steps__acts">
                  <Button
                    type="button"
                    tone="ghost"
                    disabled={index === 0}
                    aria-label={copy.up}
                    onClick={() => {
                      move(index, index - 1);
                    }}
                  >
                    ↑
                  </Button>
                  <Button
                    type="button"
                    tone="ghost"
                    disabled={index === fields.length - 1}
                    aria-label={copy.down}
                    onClick={() => {
                      move(index, index + 1);
                    }}
                  >
                    ↓
                  </Button>
                  <Button
                    type="button"
                    tone="ghost"
                    aria-label={copy.remove}
                    onClick={() => {
                      remove(index);
                    }}
                  >
                    ✕
                  </Button>
                </span>
              ) : null}
              {errors.steps?.[index]?.text?.message === undefined ? null : (
                <small role="alert" className="packing-steps__err">
                  {errors.steps[index]?.text?.message}
                </small>
              )}
            </li>
          ))}
        </ol>
        {errors.steps?.message === undefined ? null : (
          <small role="alert" className="packing-steps__err">
            {errors.steps.message}
          </small>
        )}
        {save.isError ? <Alert tone="error">{copy.saveFailed}</Alert> : null}
        {canWrite ? (
          <div className="packing-steps__foot">
            <Button
              type="button"
              tone="secondary"
              disabled={fields.length >= PACKING_STEPS_MAX}
              onClick={() => {
                append({ text: '' });
              }}
            >
              {copy.add}
            </Button>
            <Button type="submit" tone="primary" disabled={save.isPending}>
              {save.isPending ? copy.saving : copy.save}
            </Button>
            {saved ? <small role="status">{copy.saved}</small> : null}
          </div>
        ) : null}
      </form>
    </DetailSection>
  );
}

/** A variant picker over the same editor: a variant's own non-empty list overrides the product's. */
export function PackingStepsVariantOverride({
  productId,
  variants,
  canWrite,
}: {
  readonly productId: string;
  readonly variants: readonly { readonly id: string; readonly label: string }[];
  readonly canWrite: boolean;
}): ReactElement {
  const copy = useMessages('products').packingSteps;
  const [variantId, setVariantId] = useState(variants[0]?.id ?? '');
  return (
    <div className="packing-steps__override">
      <label className="packing-steps__pick">
        {copy.variantPick}
        <select
          value={variantId}
          onChange={(event) => {
            setVariantId(event.target.value);
          }}
        >
          {variants.map((variant) => (
            <option key={variant.id} value={variant.id}>
              {variant.label}
            </option>
          ))}
        </select>
      </label>
      {variantId === '' ? null : (
        <PackingStepsSection key={variantId} productId={productId} variantId={variantId} canWrite={canWrite} />
      )}
    </div>
  );
}
