/**
 * SettingsPageTemplate stories: a multi-section settings page, a long page with sections of
 * mixed length (the contents marker and the condensed title), single column, and read-only.
 */
import type { ReactElement } from 'react';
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
const filler = (n: number): ReactElement => (
  <>
    {Array.from({ length: n }, (_, i) => (
      <p key={i}>Setting {i + 1}: a value an operator may change here.</p>
    ))}
  </>
);
const mixedSections: SettingsPageSection[] = [
  { id: 'general', label: 'General', title: 'General', children: filler(3) },
  { id: 'platform', label: 'Platform settings', title: 'Platform settings', children: filler(14) },
  { id: 'limits', label: 'Request limit', title: 'Request limit', children: filler(2) },
  { id: 'stock', label: 'Stock and price', title: 'Stock and price', children: filler(5) },
  { id: 'shipping', label: 'Who ships', title: 'Who ships', children: filler(8) },
  { id: 'advanced', label: 'Advanced', title: 'Advanced', children: filler(3) },
];
export const MixedSectionLengths: Story = {
  render: () => (
    <SettingsPageTemplate eyebrow="Settings" title="Shop connection" short="Shop connection" description="Scroll: the marker spans the bold entries, and the title opens above the contents." sections={mixedSections} actions={<Button tone="primary">Save</Button>} />
  ),
};
export const SingleColumn: Story = {
  render: () => <SettingsPageTemplate title="Currency" short="Currency" singleColumn sections={sections} />,
};
export const ReadOnly: Story = {
  render: () => <SettingsPageTemplate title="Currency" short="Currency" readOnly sections={sections} />,
};
