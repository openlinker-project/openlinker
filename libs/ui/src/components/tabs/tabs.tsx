import * as RadixTabs from '@radix-ui/react-tabs';
import { motion } from 'motion/react';
import {
  createContext,
  forwardRef,
  useContext,
  useId,
  useState,
  type ComponentPropsWithoutRef,
} from 'react';
import { THUMB_SPRING } from '../motion-presets/motion-presets';

/**
 * The active value and a per-instance id for the underline, so the active
 * trigger can draw one shared `layoutId` element that slides between tabs with
 * the same spring as the navbar switches (#4451). Radix keeps its own value
 * private, so the root mirrors it here.
 */
const TabsInkContext = createContext<{ value: string | undefined; inkId: string } | null>(null);

export const Tabs = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof RadixTabs.Root>>(
  function Tabs({ className = '', value, defaultValue, onValueChange, ...props }, ref) {
    const classes = ['tabs', className].filter(Boolean).join(' ');
    const inkId = useId();
    const [uncontrolled, setUncontrolled] = useState(defaultValue);
    const current = value ?? uncontrolled;
    return (
      <TabsInkContext.Provider value={{ value: current, inkId }}>
        <RadixTabs.Root
          ref={ref}
          className={classes}
          value={value}
          defaultValue={defaultValue}
          onValueChange={(next) => {
            setUncontrolled(next);
            onValueChange?.(next);
          }}
          {...props}
        />
      </TabsInkContext.Provider>
    );
  },
);

export const TabsList = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof RadixTabs.List>
>(function TabsList({ className = '', ...props }, ref) {
  const classes = ['tabs__list', className].filter(Boolean).join(' ');
  return <RadixTabs.List ref={ref} className={classes} {...props} />;
});

export const TabsTrigger = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<typeof RadixTabs.Trigger>
>(function TabsTrigger({ className = '', children, ...props }, ref) {
  const classes = ['tabs__trigger', className].filter(Boolean).join(' ');
  const ink = useContext(TabsInkContext);
  const active = ink !== null && ink.value === props.value;
  // `data-tab-value` lets a caller find a trigger by its tab (e.g. to measure it for a guided jump).
  return (
    <RadixTabs.Trigger ref={ref} className={classes} data-tab-value={props.value} {...props}>
      {children}
      {active && !props.asChild ? (
        <motion.span
          className="tabs__underline"
          aria-hidden="true"
          layoutId={`tabs-ink-${ink.inkId}`}
          transition={THUMB_SPRING}
        />
      ) : null}
    </RadixTabs.Trigger>
  );
});

export const TabsContent = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof RadixTabs.Content>
>(function TabsContent({ className = '', ...props }, ref) {
  const classes = ['tabs__content', className].filter(Boolean).join(' ');
  return <RadixTabs.Content ref={ref} className={classes} {...props} />;
});
