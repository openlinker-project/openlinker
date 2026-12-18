// Ported from libs/ui/src/components/motion-popover/motion-popover.stories.tsx (the design book) for design-sync.
import { useEffect } from 'react';
import { Button, MotionPopover, useAnchoredPopover } from '@openlinker/ui';
import type { PopoverPlacement } from '@openlinker/ui';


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

function Demo({ placement }: { placement: PopoverPlacement }) {
  const popover = useAnchoredPopover({ width: 260, placement });
  // Open the real panel after mount so the card shows it (it opens on click).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  useSettledMotionPanels();
  useEffect(() => { popover.toggle(); }, []);
  return (
    <div style={{ padding: placement === 'up' ? '200px 48px 48px' : '48px 48px 200px' }}>
      <button ref={popover.anchorRef} type="button" className="button button--secondary" aria-expanded={popover.open} onClick={popover.toggle}>
        Shipping details
      </button>
      <MotionPopover
        ref={popover.popoverRef}
        open={popover.open}
        position={popover.position}
        host={popover.host}
        placement={placement}
        width={260}
        title="InPost Paczkomat"
      >
        <p>Parcel locker KRA01M, ul. Floriańska 12, Kraków. Dispatch by 2026-12-04 16:00.</p>
        <Button tone="secondary" className="button--sm" onClick={popover.close}>
          Close
        </Button>
      </MotionPopover>
    </div>
  );
}

export const OpensDown = () => <Demo placement="down" />;
export const OpensUp = () => <Demo placement="up" />;
