/**
 * SettingsFactsBar stories: a strip of read-only facts, including mono, wide and noted cells.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { SettingsFactsBar } from '../../index';

const meta: Meta = { title: 'Components/SettingsFactsBar', component: SettingsFactsBar, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = {
  render: () => (
    <SettingsFactsBar
      facts={[
        { id: 'currency', label: 'Reporting currency', value: 'PLN' },
        { id: 'source', label: 'Rate source', value: 'NBP table A' },
        { id: 'adapter', label: 'Adapter', value: 'allegro.publicapi.v1', mono: true },
      ]}
    />
  ),
};
export const WideWithNote: Story = {
  render: () => (
    <SettingsFactsBar
      facts={[
        { id: 'budget', label: 'Sweep budget', value: '500 per run', note: 'Default' },
        { id: 'cadence', label: 'Deletion audit', value: '0 * * * *', mono: true, wide: true, note: 'Applies at the next scheduler start' },
      ]}
    />
  ),
};
