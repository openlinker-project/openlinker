/**
 * InlineDisclosure stories: a read-only value with an inline change control, collapsed and open.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { InlineDisclosure } from '../../index';

const meta: Meta = { title: 'Components/InlineDisclosure', component: InlineDisclosure, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const body = (
  <select className="input" defaultValue="pln">
    <option value="pln">PLN - Polish zloty</option>
    <option value="eur">EUR - Euro</option>
  </select>
);

export const Collapsed: Story = {
  render: () => <InlineDisclosure label="Reporting currency" value="PLN">{body}</InlineDisclosure>,
};
export const Open: Story = {
  render: () => (
    <InlineDisclosure label="Reporting currency" value="PLN" changeLabel="Change currency" defaultOpen>
      {body}
    </InlineDisclosure>
  ),
};
