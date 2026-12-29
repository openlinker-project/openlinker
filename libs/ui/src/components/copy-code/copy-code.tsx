/**
 * CopyCode
 *
 * A code a person may need to read out or paste (a tracking number), as one
 * button: the code, and a copy glyph that appears on hover or focus. It wears the
 * `bench-copy` look so the label card reads the same on the bench and on the order.
 * The clipboard write and the "copied" timer are the shared `useCopy` (#4318).
 *
 * @module apps/web/src/shared/ui
 */
import type { ReactElement } from 'react';
import { useCopy } from '../../hooks/use-copy';
import { interpolate } from '../../labels/interpolate';
import { useUiLabels, type UiLabelGroup } from '../../labels/ui-labels';

export function CopyCode({
  text,
  label,
  labels,
}: {
  readonly text: string;
  /** What is shown, when shorter than what is copied (e.g. a middle-shortened order number). */
  readonly label?: string;
  /** Overrides for single labels on this instance; the rest come from UiLabelsProvider. */
  readonly labels?: Partial<UiLabelGroup<'common'>>;
}): ReactElement {
  const common = useUiLabels('common', labels);
  const { copied: done, copy } = useCopy(text);
  return (
    <button
      type="button"
      className="bench-copy"
      aria-label={interpolate(done ? common.copiedId : common.copyId, { id: text })}
      onClick={copy}
    >
      <code title={text}>{label ?? text}</code>
      <svg
        viewBox="0 0 24 24"
        width={13}
        height={13}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {done ? (
          <path d="M5 12.6l4.2 4.2L19 7.2" />
        ) : (
          <>
            <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
            <path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
          </>
        )}
      </svg>
    </button>
  );
}
