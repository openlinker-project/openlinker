/**
 * SettingsPageTemplate stories: a multi-section settings page, single column, and read-only.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, SettingsPageTemplate } from '../../index';
import type { SettingsPageSection } from '../../index';

const meta: Meta = { title: 'Components/SettingsPageTemplate', component: SettingsPageTemplate, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const sections: SettingsPageSection[] = [
  { id: 'currency', label: 'Currency', title: 'Reporting currency', hint: 'Changing it does not restate past orders.', children: <p>PLN, rates from NBP table A.</p> },
  { id: 'coverage', label: 'Coverage', title: 'Coverage', children: <p>12 orders in EUR have no stamped rate yet.</p> },
];

export const Default: Story = {
  render: () => (
    <SettingsPageTemplate eyebrow="Settings" title="Currency" short="Currency" description="How order totals are expressed across currencies." sections={sections} actions={<Button tone="primary">Save</Button>} />
  ),
};
export const SingleColumn: Story = {
  render: () => <SettingsPageTemplate title="Currency" short="Currency" singleColumn sections={sections} />,
};
export const ReadOnly: Story = {
  render: () => <SettingsPageTemplate title="Currency" short="Currency" readOnly sections={sections} />,
};
