/**
 * ErrorPopoverTooltip
 *
 * `IconWithOnHoverPopoverTooltip` with the error octagon and the error tone
 * filled in: the mark that says "this stops you" and opens what is wrong on
 * hover, focus or tap. The sibling of `WarningPopoverTooltip`.
 *
 * @module shared/ui
 */
import type { ReactElement } from 'react';
import {
  IconWithOnHoverPopoverTooltip,
  type IconWithOnHoverPopoverTooltipProps,
} from '../icon-with-popover-tooltip/icon-with-popover-tooltip';
import { ErrorIcon } from '../icons/icons';

export type ErrorPopoverTooltipProps = Omit<IconWithOnHoverPopoverTooltipProps, 'icon' | 'tone'>;

export function ErrorPopoverTooltip(props: ErrorPopoverTooltipProps): ReactElement {
  return <IconWithOnHoverPopoverTooltip {...props} icon={<ErrorIcon />} tone="error" />;
}
