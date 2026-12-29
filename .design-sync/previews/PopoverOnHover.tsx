// Ported from libs/ui/src/components/popover-on-hover/popover-on-hover.stories.tsx (the design book) for design-sync.
import { useEffect, useRef, type ReactNode } from 'react';

// Taps the real trigger after first paint (the panel opens on hover, focus or tap) so the card shows it open.
// The capture freezes the page clock, so Motion's entrance never leaves its first frame.
// Put the real panel (rendered by the component) in its end state: opacity 1, centred, sharp.
const settleMotionPanels = () =>
  document.querySelectorAll<HTMLElement>('.motion-popover').forEach((el) => {
    el.style.opacity = '1';
    el.style.transform = 'translateX(-50%)';
    el.style.filter = 'none';
  });
// Settle each panel the moment it appears, with no timer to race the capture.
const useSettledMotionPanels = () => {
  useEffect(() => {
    settleMotionPanels();
    const mo = new MutationObserver(settleMotionPanels);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
    return () => mo.disconnect();
  }, []);
};
const FocusOnMount = ({ children }: { children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null);
  useSettledMotionPanels();
  useEffect(() => { ref.current?.querySelector<HTMLElement>('button, [tabindex]')?.click(); }, []);
  return <div ref={ref}>{children}</div>;
};

import { PopoverOnHover } from '@openlinker/ui';


export const Default = () => (<FocusOnMount>
    <div style={{ padding: '48px 48px 200px' }}>
      <PopoverOnHover
        title="Order #A-10293"
        trigger={(props) => (
          <button type="button" className="button button--secondary" {...props}>
            Hover for details
          </button>
        )}
      >
        2 items, 249.00 PLN, InPost Paczkomat. Paid via Przelewy24.
      </PopoverOnHover>
    </div></FocusOnMount>
  );

export const UpwardAlignedEnd = () => (<FocusOnMount>
    <div style={{ padding: '200px 48px 48px', display: 'flex', justifyContent: 'flex-end' }}>
      <PopoverOnHover
        ariaLabel="Stock breakdown"
        placement="up"
        align="end"
        width={240}
        trigger={(props) => (
          <button type="button" className="button button--secondary" {...props}>
            12 in stock
          </button>
        )}
      >
        Warehouse MAIN: 9. Store Kraków: 3.
      </PopoverOnHover>
    </div></FocusOnMount>
  );
