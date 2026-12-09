/**
 * Popover (Radix wrapper)
 *
 * The public surface is this wrapper; Radix is an implementation detail.
 *
 * **Where the content renders is the point** (#2537). `.data-table__container`
 * sets `overflow-x: auto`, so anything positioned inside a cell is clipped at
 * the table's edge - reproduced while building the sales-document mockup, where
 * a panel opened from the last column was cut in half. `PopoverContent` renders
 * into a portal at the document root, outside every clipping ancestor, and
 * Radix's collision handling then keeps it inside the viewport. A cell-anchored
 * popover therefore needs no positioning code of its own.
 *
 * A portal alone leaves one gap: the content is positioned once against the
 * trigger's rect, so scrolling the clipping ancestor slides the trigger away
 * from a panel that stays put. `dismissOnViewportChange` closes it instead of
 * chasing it, which is the right answer for a panel anchored to a row: the row
 * the operator opened it from is no longer where they are looking.
 *
 * `animated` content plays the same spring entrance and exit as the top bar's
 * user menu (`popoverEntrance`, #4526), so the app's popovers share one motion.
 * The root shares its open state through context, which is what lets the
 * content stay mounted long enough to play the exit.
 *
 * @module shared/ui
 */
import * as RadixPopover from '@radix-ui/react-popover';
import { AnimatePresence, motion } from 'motion/react';
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ComponentPropsWithoutRef,
  type ReactElement,
} from 'react';
import { popoverEntrance } from '../motion-presets/motion-presets';

export const PopoverTrigger = RadixPopover.Trigger;
export const PopoverClose = RadixPopover.Close;
export const PopoverAnchor = RadixPopover.Anchor;

/** Marks our own content node, so the dismiss handler can ignore scrolls inside it. */
const CONTENT_SLOT = 'popover-content';

/** The root's open state, read by `animated` content to keep itself mounted through the exit. */
const PopoverOpenContext = createContext(false);

export interface PopoverProps extends ComponentPropsWithoutRef<typeof RadixPopover.Root> {
  /**
   * Close the popover when anything scrolls or the window resizes.
   *
   * Opt-in rather than the default: a popover anchored to a page-level control
   * (a filter, an infotip) should survive an incidental scroll, while one
   * anchored to a table row should not outlive the row's position. Both are
   * legitimate, so the caller says which it is.
   */
  dismissOnViewportChange?: boolean;
}

export function Popover({
  dismissOnViewportChange = false,
  open,
  defaultOpen,
  onOpenChange,
  children,
  ...props
}: PopoverProps): ReactElement {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen ?? false);
  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : uncontrolledOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  useEffect(() => {
    if (!dismissOnViewportChange || !isOpen) return undefined;

    const dismiss = (event: Event): void => {
      // A scroll inside the popover's own body is not the ancestor moving out
      // from under it, and closing on it would make a scrollable panel unusable.
      const target = event.target;
      if (
        event.type === 'scroll' &&
        target instanceof Element &&
        target.closest(`[data-slot="${CONTENT_SLOT}"]`) !== null
      ) {
        return;
      }
      setOpen(false);
    };

    // Capture, because a scroll event does not bubble: the clipping ancestor is
    // what moves, and only the capture path reaches the window from it.
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [dismissOnViewportChange, isOpen, setOpen]);

  return (
    <PopoverOpenContext.Provider value={isOpen}>
      <RadixPopover.Root {...props} open={isOpen} onOpenChange={setOpen}>
        {children}
      </RadixPopover.Root>
    </PopoverOpenContext.Provider>
  );
}

export interface PopoverContentProps extends ComponentPropsWithoutRef<typeof RadixPopover.Content> {
  /**
   * Where to portal to. A modal `<dialog>` sits in the browser's top layer above
   * anything in `<body>`, so a popover opened from inside one passes the dialog.
   */
  container?: HTMLElement | null;
  /**
   * Play the shared spring entrance and exit (the top bar's user menu motion).
   * Reads the open state from this package's `Popover` root, so it renders
   * nothing under any other root.
   */
  animated?: boolean;
}

export const PopoverContent = forwardRef<HTMLDivElement, PopoverContentProps>(function PopoverContent(
  { className = '', sideOffset = 6, collisionPadding = 8, container, animated = false, children, ...props },
  ref,
) {
  const open = useContext(PopoverOpenContext);
  const classes = ['popover__content', className].filter(Boolean).join(' ');
  if (animated) {
    return (
      <AnimatePresence>
        {open ? (
          <RadixPopover.Portal container={container ?? undefined} forceMount>
            <RadixPopover.Content
              ref={ref}
              asChild
              forceMount
              sideOffset={sideOffset}
              collisionPadding={collisionPadding}
              {...props}
            >
              <motion.div
                data-slot={CONTENT_SLOT}
                className={classes}
                style={{ transformOrigin: 'var(--radix-popover-content-transform-origin)' }}
                {...popoverEntrance(true)}
              >
                {children}
              </motion.div>
            </RadixPopover.Content>
          </RadixPopover.Portal>
        ) : null}
      </AnimatePresence>
    );
  }
  return (
    <RadixPopover.Portal container={container ?? undefined}>
      <RadixPopover.Content
        ref={ref}
        data-slot={CONTENT_SLOT}
        className={classes}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        {...props}
      >
        {children}
      </RadixPopover.Content>
    </RadixPopover.Portal>
  );
});
