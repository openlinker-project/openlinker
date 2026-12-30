/**
 * WordBadge stories: the six statuses, plain and with a panel, and what a panel can hold.
 */
import type { ReactNode } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, StatusBadge, WordBadge, WordBadgeInfo, type WordBadgeKind } from '../../index';

const WORDS: Record<WordBadgeKind, string> = {
  todo: 'To send',
  hold: 'On hold',
  bad: 'Problem',
  sent: 'Sent',
  done: 'Delivered',
  off: 'Cancelled',
};
const KINDS = Object.keys(WORDS) as WordBadgeKind[];

const row = { display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' } as const;
const room = { padding: '24px 24px 280px' } as const;

const meta: Meta = { title: 'Components/WordBadge', component: WordBadge, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Kinds: Story = {
  render: () => (
    <div style={row}>
      {KINDS.map((kind) => (
        <WordBadge key={kind} kind={kind} label={WORDS[kind]} />
      ))}
    </div>
  ),
};

export const WithDetails: Story = {
  render: () => (
    <div style={{ ...row, ...room }}>
      {KINDS.map((kind) => (
        <WordBadge
          key={kind}
          kind={kind}
          label={WORDS[kind]}
          info={<WordBadgeInfo title="The label is ready" text="Stick it on the parcel and hand it over." />}
        />
      ))}
    </div>
  ),
};

/** The words of the panel without the pill, so every part is visible at once. */
const Panel = ({ children }: { children: ReactNode }) => (
  <div className="popover__content word-badge-panel">
    <div className="word-badge-info">{children}</div>
  </div>
);

export const PanelContents: Story = {
  render: () => (
    <div style={{ ...row, alignItems: 'flex-start' }}>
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
  ),
};
