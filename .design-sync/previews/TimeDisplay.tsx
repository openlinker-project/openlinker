// Ported from libs/ui/src/components/time-display/time-display.stories.tsx (the design book) for design-sync.
// `relative` uses the host's relativeTime formatter (the app supplies one through UiLabelsProvider);
// the default formatter prints an absolute date. "Now" is pinned so the card is deterministic.
import type { CSSProperties, ReactNode } from 'react';
import { DEFAULT_UI_LABELS, TimeDisplay, UiLabelsProvider } from '@openlinker/ui';

const iso = '2026-11-28T14:02:11Z';
const NOW = Date.parse('2026-12-03T12:00:00Z');
const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8 };
const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const format = {
  number: (v: number, o?: Intl.NumberFormatOptions) => v.toLocaleString('en', o),
  date: (s: string) => new Date(s).toLocaleDateString('en', { dateStyle: 'medium' }),
  time: (s: string) => new Date(s).toLocaleTimeString('en', { timeStyle: 'short' }),
  dateTime: (s: string) => new Date(s).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' }),
  relativeTime: (s: string) => {
    const days = Math.round((Date.parse(s) - NOW) / 86_400_000);
    return Math.abs(days) >= 1 ? rtf.format(days, 'day') : rtf.format(Math.round((Date.parse(s) - NOW) / 3_600_000), 'hour');
  },
};
const Host = ({ children }: { children: ReactNode }) => (
  <UiLabelsProvider labels={DEFAULT_UI_LABELS} format={format}>{children}</UiLabelsProvider>
);

export const Formats = () => (
  <Host>
    <div style={stack}>
      <span>date: <TimeDisplay iso={iso} format="date" /></span>
      <span>datetime: <TimeDisplay iso={iso} format="datetime" /></span>
      <span>time: <TimeDisplay iso={iso} format="time" /></span>
      <span>relative: <TimeDisplay iso={iso} format="relative" /></span>
    </div>
  </Host>
);
export const Default = () => <TimeDisplay iso={iso} />;
