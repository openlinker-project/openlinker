import * as RadixTooltip from '@radix-ui/react-tooltip';
import { AnimatePresence, motion } from 'motion/react';
import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react';
import { popoverEntrance } from '../motion-presets/motion-presets';

interface TooltipProviderProps extends ComponentPropsWithoutRef<typeof RadixTooltip.Provider> {
  children: ReactNode;
}

/**
 * Mount once near the app root (e.g. in `App` alongside `ToastProvider`) so
 * the delay-group behavior works across every tooltip in the tree.
 */
export function TooltipProvider({
  children,
  delayDuration = 250,
  ...props
}: TooltipProviderProps): React.ReactElement {
  return (
    <RadixTooltip.Provider delayDuration={delayDuration} {...props}>
      {children}
    </RadixTooltip.Provider>
  );
}

export const Tooltip = RadixTooltip.Root;
export const TooltipTrigger = RadixTooltip.Trigger;

export const TooltipContent = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof RadixTooltip.Content>
>(function TooltipContent({ className = '', sideOffset = 6, children, ...props }, ref) {
  const classes = ['tooltip__content', className].filter(Boolean).join(' ');
  return (
    <RadixTooltip.Portal>
      <RadixTooltip.Content ref={ref} className={classes} sideOffset={sideOffset} {...props}>
        {children}
        <RadixTooltip.Arrow className="tooltip__arrow" />
      </RadixTooltip.Content>
    </RadixTooltip.Portal>
  );
});

export interface TooltipAnimatedContentProps
  extends Omit<
    ComponentPropsWithoutRef<typeof RadixTooltip.Content>,
    'forceMount' | 'asChild' | 'aria-label'
  > {
  /** Controlled open state of the parent `Tooltip`; needed to play the exit. */
  open: boolean;
  /** What a screen reader says; the visible content may carry a count or a glyph. */
  label: string;
}

/**
 * A tooltip that looks and opens like `DropdownMenuAnimatedContent` with a
 * single row. For a row of controls where some open a menu and others only
 * have a name to show, so both kinds of hover read as one family. It stays a
 * tooltip: nothing in it can be focused or clicked.
 */
export const TooltipAnimatedContent = forwardRef<HTMLDivElement, TooltipAnimatedContentProps>(
  function TooltipAnimatedContent({ className = '', children, open, label, ...props }, ref) {
    const classes = ['dropdown-menu__content', 'tooltip__menu', className].filter(Boolean).join(' ');
    return (
      <AnimatePresence>
        {open ? (
          <RadixTooltip.Portal forceMount>
            <RadixTooltip.Content
              ref={ref}
              asChild
              forceMount
              sideOffset={6}
              aria-label={label}
              {...props}
            >
              <motion.div
                className={classes}
                style={{ transformOrigin: 'var(--radix-tooltip-content-transform-origin)' }}
                {...popoverEntrance(true)}
              >
                <div className="dropdown-menu__item">{children}</div>
              </motion.div>
            </RadixTooltip.Content>
          </RadixTooltip.Portal>
        ) : null}
      </AnimatePresence>
    );
  }
);
