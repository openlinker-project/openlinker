// Ported from libs/ui/src/components/icon-with-popover-tooltip/icon-with-popover-tooltip.stories.tsx (the design book) for design-sync.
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

import type { CSSProperties } from 'react';
import { IconWithOnHoverPopoverTooltip, InfoIcon, WarningIcon } from '@openlinker/ui';

const row: CSSProperties = { display: 'flex', gap: 24, padding: 48 };


export const Tones = () => (
    <div style={row}>
      <IconWithOnHoverPopoverTooltip icon={<WarningIcon />} label="Token expires soon" title="Token expires in 6 days" tone="warning">
        Refresh Allegro credentials before 2026-12-09.
      </IconWithOnHoverPopoverTooltip>
      <IconWithOnHoverPopoverTooltip icon={<WarningIcon />} label="Sync failed" title="Sync failed" tone="error">
        HTTP 503 from api.allegro.pl on 12 consecutive attempts.
      </IconWithOnHoverPopoverTooltip>
      <IconWithOnHoverPopoverTooltip icon={<InfoIcon />} label="About this figure" tone="info">
        Net sales exclude VAT and cancelled orders.
      </IconWithOnHoverPopoverTooltip>
      <IconWithOnHoverPopoverTooltip icon={<InfoIcon />} label="Note" tone="neutral">
        Imported from PrestaShop on 2026-11-30.
      </IconWithOnHoverPopoverTooltip>
    </div>
  );

export const OpensUpwardAlignedEnd = () => (<FocusOnMount>
    <div style={{ ...row, paddingTop: 160, justifyContent: 'flex-end' }}>
      <IconWithOnHoverPopoverTooltip icon={<WarningIcon />} label="Low stock" tone="warning" placement="up" align="end" width={260}>
        Only 2 units of SKU PS-1042 left across all locations.
      </IconWithOnHoverPopoverTooltip>
    </div></FocusOnMount>
  );
