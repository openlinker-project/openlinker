import type { ReactElement } from 'react';
import { useUiLabels, type UiLabelGroup } from '../../labels/ui-labels';

interface EmptyValueProps {
  label?: string;
  /** Overrides for single labels on this instance; the rest come from UiLabelsProvider. */
  labels?: Partial<UiLabelGroup<'emptyValue'>>;
}

export function EmptyValue({ label, labels }: EmptyValueProps): ReactElement {
  const copy = useUiLabels('emptyValue', labels);
  return (
    <span className="text-muted" aria-label={label ?? copy.label}>
      —
    </span>
  );
}
