import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { Link } from 'react-router-dom';
import { useUiLabels, type UiLabelGroup } from '../../labels/ui-labels';
import { CopyButton } from '../copy-button/copy-button';

interface EntityLabelProps extends Omit<ComponentPropsWithoutRef<'span'>, 'id'> {
  id: string;
  loading?: boolean;
  name?: string | null;
  showId?: boolean;
  /**
   * Composites that pair this label with their own copy affordance (e.g.
   * `ConnectionCell`'s `CopyableId` line) opt the built-in button out, so the
   * same id never grows two copy controls (#2027).
   */
  showCopy?: boolean;
  /**
   * Accessible name of the built-in copy button. Defaults to `Copy {id}`, which
   * a screen reader spells out character by character — 32 hex digits on every
   * row of a table. A caller that can resolve the id to something human should
   * pass it ("Copy order ID 6839-2911-4402"), mirroring `CopyableId`'s
   * `copyLabel` (#1996). Kept optional so no existing call site changes.
   */
  copyLabel?: string;
  /** Accessible name once the copy succeeded. Defaults to `Copied {id}`. */
  copiedLabel?: string;
  /**
   * `title` on the rendered name, overriding the default (the name itself).
   *
   * For a caller that SHORTENS what it passes as `name`: the default would then
   * tooltip the shortened form, leaving the full value unreachable to a sighted
   * user. `OrderIdentityCell` passes the full order number, because Allegro's
   * order number is a 36-character id that its own cell must shorten (#2089).
   */
  nameTitle?: string;
  /** Overrides for single labels on this instance; the rest come from UiLabelsProvider. */
  labels?: Partial<UiLabelGroup<'common'>>;
  to?: string;
  /**
   * Fired when the inner name link is clicked (navigation), never when the
   * "Copy id" button is clicked — the outer `<span>` wraps both, so a plain
   * `onClick` on the whole component would double-fire on Copy clicks too.
   */
  onNavigate?: () => void;
}

export const EntityLabel = forwardRef<HTMLSpanElement, EntityLabelProps>(function EntityLabel(
  {
    id,
    loading = false,
    name,
    showId = true,
    showCopy = true,
    copyLabel,
    copiedLabel,
    nameTitle,
    to,
    onNavigate,
    labels,
    className = '',
    ...props
  },
  ref,
) {
  const common = useUiLabels('common', labels);
  const classes = ['entity-label', className].filter(Boolean).join(' ');
  const resolvedName = name ?? null;
  // `?? undefined` rather than `?? id`: both consumers sit inside the
  // `resolvedName ?` branch below, so the third rung is unreachable — it exists
  // only because `title` takes `string | undefined`, and defaulting an
  // unreachable rung to the raw id would read as a behaviour somebody relies on.
  const resolvedTitle = nameTitle ?? resolvedName ?? undefined;

  const nameNode = loading ? (
    <span className="entity-label__name entity-label__name--loading" aria-busy="true">
      …
    </span>
  ) : resolvedName ? (
    to ? (
      <Link
        to={to}
        className="entity-label__name entity-label__name--link"
        onClick={onNavigate}
        title={resolvedTitle}
      >
        {resolvedName}
      </Link>
    ) : (
      <span className="entity-label__name" title={resolvedTitle}>
        {resolvedName}
      </span>
    )
  ) : (
    <span className="entity-label__name entity-label__name--unknown" title={id}>
      {common.unknown}
    </span>
  );

  const idChip = showId ? (
    <code className="entity-label__id mono-text" title={id}>
      {shortenId(id)}
    </code>
  ) : null;

  // With a copy control the whole label (name + id chip + button) sits in ONE
  // pill, so the button reads as part of the identity rather than a stray
  // control beside it.
  if (showCopy) {
    return (
      <CopyButton
        ref={ref}
        value={id}
        compact={!showId}
        className={classes}
        ariaLabel={copyLabel}
        copiedAriaLabel={copiedLabel}
        // `title={id}`, NOT a mirror of `aria-label` (#2091): a sighted operator
        // needs to know what Copy writes on a row whose visible identity is the
        // order NUMBER while the clipboard gets the internal id.
        title={id}
        {...props}
      >
        {nameNode}
        {idChip}
      </CopyButton>
    );
  }

  return (
    <span ref={ref} className={classes} {...props}>
      {nameNode}
      {idChip}
    </span>
  );
});

const OL_ID_PATTERN = /^(ol_[a-z][a-z0-9-]*_)(.+)$/;

/**
 * Shared id-shortening rule (#2027). Exported so composites like
 * `ConnectionCell` that pair `EntityLabel` with `CopyableId` reuse the exact
 * same shortening algorithm instead of growing a second implementation.
 */
export function shortenId(id: string): string {
  const match = OL_ID_PATTERN.exec(id);
  if (match) {
    const [, prefix, rest] = match;
    if (rest.length <= 6) return id;
    return `${prefix}${rest.slice(0, 4)}…${rest.slice(-2)}`;
  }
  if (id.length <= 14) return id;
  return `${id.slice(0, 8)}…${id.slice(-4)}`;
}
