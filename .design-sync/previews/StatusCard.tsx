// Ported from libs/ui/src/components/status-card/status-card.stories.tsx (the design book) for design-sync.
import type { CSSProperties } from 'react';
import { StatusCard, StatusCardBadge } from '@openlinker/ui';


const icon = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M4 12h16M12 4v16" />
  </svg>
);
const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12 };

export const Panel = () => (
    <StatusCard icon={icon} title="Allegro connection" aside={<StatusCardBadge tone="ok">Connected</StatusCardBadge>}>
      Last order sync 2 minutes ago. 1,204 active offers.
    </StatusCard>
  );
export const Compact = () => (
    <div style={stack}>
      <StatusCard variant="compact" icon={icon} title="Webhooks" aside={<StatusCardBadge tone="wait" pulse>Syncing</StatusCardBadge>} />
      <StatusCard variant="compact" icon={icon} title="Token" aside={<StatusCardBadge tone="warn">Expires in 6 days</StatusCardBadge>} />
      <StatusCard variant="compact" icon={icon} title="InPost" aside={<StatusCardBadge tone="err">Auth failing</StatusCardBadge>} />
      <StatusCard variant="compact" icon={icon} title="Erli" aside={<StatusCardBadge tone="off">Disabled</StatusCardBadge>} />
    </div>
  );
