// Ported from libs/ui/src/components/word-badge/word-badge.stories.tsx (the design book) for design-sync.
import { WordBadge, WordBadgeInfo, type WordBadgeKind } from '@openlinker/ui';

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


export const Kinds = () => (
    <div style={row}>
      {KINDS.map((kind) => (
        <WordBadge key={kind} kind={kind} label={WORDS[kind]} />
      ))}
    </div>
  );

export const WithDetails = () => (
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
  );
