import type { ReactElement } from 'react';
import { Alert } from '../alert/alert';
import { useUiLabels, type UiLabelGroup } from '../../labels/ui-labels';

interface FormErrorSummaryProps {
  errors: string[];
  title?: string;
  /** Overrides for single labels on this instance; the rest come from UiLabelsProvider. */
  labels?: Partial<UiLabelGroup<'formErrorSummary'>>;
}

export function FormErrorSummary({
  errors,
  title,
  labels,
}: FormErrorSummaryProps): ReactElement | null {
  const copy = useUiLabels('formErrorSummary', labels);
  if (errors.length === 0) {
    return null;
  }

  return (
    <Alert tone="error" title={title ?? copy.title}>
      <ul className="form-error-summary__list">
        {errors.map((error) => (
          <li key={error}>{error}</li>
        ))}
      </ul>
    </Alert>
  );
}
