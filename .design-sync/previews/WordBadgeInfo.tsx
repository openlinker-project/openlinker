import type { ReactNode } from 'react';
// Ported from libs/ui/src/components/word-badge/word-badge.stories.tsx (the design book) for design-sync.
import { Button, StatusBadge, WordBadgeInfo } from '@openlinker/ui';

const row = { display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' } as const;

/** The words of the panel without the pill, so every part is visible at once. */
const Panel = ({ children }: { children: ReactNode }) => (
  <div className="popover__content word-badge-panel">
    <div className="word-badge-info">{children}</div>
  </div>
);

export const PanelContents = () => (
    <div style={row}>
      <Panel>
        <WordBadgeInfo
          title="The carrier refused the label"
          quote="Recipient phone: is not a valid number"
          text="Correct the data and generate the label again."
          action={<Button tone="secondary" className="button--sm">Open the order</Button>}
        />
      </Panel>
      <Panel>
        <WordBadgeInfo
          title="The delivery date has passed"
          text="The parcel is still on its way. Check its tracking and tell the buyer."
          facts={[
            { key: 'sent', label: 'Handed over', value: '21 Dec' },
            { key: 'by', label: 'Deliver by', value: '24 Dec' },
            { key: 'no', label: 'Number', value: <><span>620999701234567890123456</span><a href="#track">Track the parcel</a></> },
          ]}
        />
      </Panel>
      <Panel>
        <WordBadgeInfo extras={[<StatusBadge key="r" tone="review" withDot>Return open</StatusBadge>]} />
      </Panel>
    </div>
  );
