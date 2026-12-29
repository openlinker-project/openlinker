/**
 * CopyButton - the single "copy this value" control.
 *
 * A flat mono chip in the same language as the status chips: the value (any
 * node) on the left, a hairline, then a small copy cell. Hover warms the cell
 * to the accent and slides the "Copy" label open; copying sweeps a soft
 * success fill across the whole text like a selection, and the icon swaps to a
 * drawn tick with "Copied". All motion is transform/opacity (plus one grid-track
 * for the label) on tokens, and collapses under `prefers-reduced-motion`.
 *
 * - `children` / `display`: what sits in the chip (children win).
 * - `compact`: icon cell only, never expands (narrow table cells).
 * - `variant="icon"`: the bare cell, no value (dense rows such as the bench).
 *
 * @module shared/ui
 */
import {
  forwardRef,
  useEffect,
  type ComponentPropsWithoutRef,
  type ReactElement,
  type ReactNode,
} from 'react';

import { useCopy } from '../../hooks/use-copy';
import { interpolate } from '../../labels/interpolate';
import { useUiLabels, type UiLabelGroup } from '../../labels/ui-labels';

export interface CopyButtonProps extends Omit<ComponentPropsWithoutRef<'span'>, 'title'> {
  /** The value written to the clipboard. */
  readonly value: string;
  /** Plain text shown in the chip. Ignored when `children` is given. */
  readonly display?: string;
  /** Idle label revealed on hover. Default `common.copy`. */
  readonly label?: string;
  /** Confirmation label. Default `common.copied`. */
  readonly copiedLabel?: string;
  /** Accessible name while idle. Default `Copy {value}`. */
  readonly ariaLabel?: string;
  /** Accessible name once copied. Default `Copied {value}`. */
  readonly copiedAriaLabel?: string;
  /** `title` of the button and of a plain `display` value. */
  readonly title?: string;
  readonly variant?: 'chip' | 'icon';
  /** Icon cell only, never expands to show a label. */
  readonly compact?: boolean;
  /** Keep the label open at rest (screens where Copy must be unmissable). */
  readonly labelAlways?: boolean;
  /** Class on the `display` value element. */
  readonly valueClassName?: string;
  /** Fired when the clipboard refused (insecure context, permission). */
  readonly onFailure?: () => void;
  readonly children?: ReactNode;
  /** Overrides for single labels on this instance; the rest come from UiLabelsProvider. */
  readonly labels?: Partial<UiLabelGroup<'common'>>;
}

export const CopyButton = forwardRef<HTMLSpanElement, CopyButtonProps>(function CopyButton(
  {
    value,
    display,
    label,
    copiedLabel,
    ariaLabel,
    copiedAriaLabel,
    title,
    variant = 'chip',
    compact = false,
    labelAlways = false,
    valueClassName = '',
    className = '',
    onFailure,
    children,
    labels,
    ...props
  },
  ref,
): ReactElement {
  const common = useUiLabels('common', labels);
  const { copied, failed, copy } = useCopy(value);
  useEffect(() => {
    if (failed) onFailure?.();
  }, [failed, onFailure]);

  const name = copied
    ? (copiedAriaLabel ?? interpolate(common.copiedId, { id: value }))
    : (ariaLabel ?? interpolate(common.copyId, { id: value }));
  const showLabel = variant === 'chip' && !compact;
  const classes = [
    'copy-pill',
    variant === 'icon' ? 'copy-pill--icon' : '',
    compact ? 'copy-pill--compact' : '',
    labelAlways ? 'copy-pill--labelled' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  const content =
    variant === 'icon'
      ? null
      : (children ??
        (display !== undefined ? (
          <code className={['copy-pill__value mono-text', valueClassName].join(' ')} title={title}>
            {display}
          </code>
        ) : null));

  return (
    <span ref={ref} className={classes} data-copied={copied ? 'true' : 'false'} {...props}>
      <span className="copy-pill__fill" aria-hidden="true" />
      {content ? <span className="copy-pill__content">{content}</span> : null}
      <button
        type="button"
        className="copy-pill__action"
        aria-label={name}
        title={title}
        onClick={copy}
      >
        <span className="copy-pill__glyph" aria-hidden="true">
          <CopyGlyph />
          <CheckGlyph />
        </span>
        {showLabel ? (
          <span className="copy-pill__label" aria-hidden="true">
            <span className="copy-pill__label-clip">
              <span className="copy-pill__label-idle">{label ?? common.copy}</span>
              <span className="copy-pill__label-done">{copiedLabel ?? common.copied}</span>
            </span>
          </span>
        ) : null}
      </button>
    </span>
  );
});

function CopyGlyph(): ReactElement {
  return (
    <svg className="copy-pill__icon-idle" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 3.5v-.5a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" />
    </svg>
  );
}

function CheckGlyph(): ReactElement {
  return (
    <svg className="copy-pill__icon-done" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path className="copy-pill__tick-path" d="M3 8.5l3.2 3.2L13 4.6" />
    </svg>
  );
}
