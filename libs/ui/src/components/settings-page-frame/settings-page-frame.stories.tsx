/**
 * SettingsPageFrame stories: a settings page with a back link and extra header content.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, SettingsPageFrame } from '../../index';

const meta: Meta = { title: 'Components/SettingsPageFrame', component: SettingsPageFrame, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const sections = [
  { id: 'budget', label: 'Budgets', title: 'Sweep budgets', children: <p>Catalogue sweep: 500 products per run.</p> },
  { id: 'audit', label: 'Audit', title: 'Deletion audit', children: <p>Runs hourly. Cannot be disabled here.</p> },
];

export const Default: Story = {
  render: () => (
    <SettingsPageFrame backTo={{ to: '/settings', label: 'Settings' }} title="Sync pacing" short="Sync pacing" sections={sections} actions={<Button tone="primary">Save</Button>} />
  ),
};
export const WithHeaderExtra: Story = {
  render: () => (
    <SettingsPageFrame backTo={{ to: '/settings', label: 'Settings' }} headerExtra={<span className="text-muted">Values set by env on the worker may differ.</span>} title="Sync pacing" short="Sync pacing" sections={sections} />
  ),
};
