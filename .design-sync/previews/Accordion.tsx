// A titled section with a count that eases open and closed.
import { Accordion } from '@openlinker/ui';

const rows = (n: number) => (
  <ul style={{ margin: 0, padding: '8px 12px', display: 'grid', gap: 6 }}>
    {Array.from({ length: n }, (_, i) => <li key={i}>Job run {i + 1}</li>)}
  </ul>
);

export const Closed = () => (
  <Accordion title="Job history from the last 7 days" count={46}>
    {rows(6)}
  </Accordion>
);

export const Open = () => (
  <Accordion title="Job history from the last 7 days" count={46} defaultOpen>
    {rows(6)}
  </Accordion>
);

export const WithoutCount = () => <Accordion title="Details">{rows(3)}</Accordion>;

export const LongBody = () => (
  <Accordion title="Connections" count={40} defaultOpen>
    {rows(40)}
  </Accordion>
);
