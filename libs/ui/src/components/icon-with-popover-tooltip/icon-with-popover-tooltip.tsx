/**
 * IconWithOnHoverPopoverTooltip
 *
 * A small icon button that explains itself in a `PopoverOnHover` panel. The
 * icon is a prop, so one component serves every mark: pass `<WarningIcon />`
 * with `tone="warning"` for a caution, `<InfoIcon />` for a definition. The
 * ready-made `WarningPopoverTooltip` is this with the warning icon filled in.
 *
 * The button opts out of the global button box (`button--bare`) and carries
 * the accessible name, because the glyph alone says nothing to a screen reader.
 *
 * @module shared/ui
 */
import type { ReactElement, ReactNode } from 'react';
import { PopoverOnHover, type PopoverOnHoverPanelApi } from '../popover-on-hover/popover-on-hover';
import type { PopoverAlign, PopoverPlacement } from '../motion-popover/motion-popover';

export type IconTooltipTone = 'warning' | 'error' | 'info' | 'neutral';

export interface IconWithOnHoverPopoverTooltipProps {
  /** The glyph, e.g. `<WarningIcon />`. */
  icon: ReactElement;
  /** Accessible name of the button: what the panel is about. */
  label: string;
  /** Muted heading above the panel content. */
  title?: ReactNode;
  tone?: IconTooltipTone;
  width?: number;
  placement?: PopoverPlacement;
  align?: PopoverAlign;
  className?: string;
  /**
   * A number shown after the glyph (how many errors, how many warnings). Say it
   * in `label` too: the visible digit alone is not read out as a count.
   */
  count?: number;
  /** The panel content, or a function of the panel's api for content with actions. */
  children: ReactNode | ((panel: PopoverOnHoverPanelApi) => ReactNode);
}

export function IconWithOnHoverPopoverTooltip({
  icon,
  label,
  title,
  tone = 'neutral',
  width,
  placement,
  align,
  className,
  count,
  children,
}: IconWithOnHoverPopoverTooltipProps): ReactElement {
  const classes = [
    'button--bare',
    'icon-tip',
    `icon-tip--${tone}`,
    count === undefined ? '' : 'icon-tip--count',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <PopoverOnHover
      title={title}
      ariaLabel={label}
      width={width}
      placement={placement}
      align={align}
      className={`popover-on-hover--${tone}`}
      trigger={(triggerProps) => (
        <button type="button" className={classes} aria-label={label} {...triggerProps}>
          {icon}
          {count === undefined ? null : (
            <span className="icon-tip__count" aria-hidden="true">
              {count}
            </span>
          )}
        </button>
      )}
    >
      {children}
    </PopoverOnHover>
  );
}
