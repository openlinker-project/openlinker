/**
 * Accordion stories: a titled section with a count, closed, open, without a count, and with a long body.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Accordion } from '../../index';

const meta: Meta = { title: 'Components/Accordion', component: Accordion, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const rows = (n: number) => (
  <ul style={{ margin: 0, padding: '8px 12px', display: 'grid', gap: 6 }}>
    {Array.from({ length: n }, (_, i) => <li key={i}>Job run {i + 1}</li>)}
  </ul>
);

export const Closed: Story = { render: () => <Accordion title="Job history from the last 7 days" count={46}>{rows(6)}</Accordion> };
export const Open: Story = {
  render: () => <Accordion title="Job history from the last 7 days" count={46} defaultOpen>{rows(6)}</Accordion>,
};
export const WithoutCount: Story = { render: () => <Accordion title="Details">{rows(3)}</Accordion> };
export const LongBody: Story = { render: () => <Accordion title="Connections" count={40} defaultOpen>{rows(40)}</Accordion> };
