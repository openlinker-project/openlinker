/**
 * SettingsIndexRow stories: rows with tones, loading and error values, a locked row, and a pending list.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { SettingsIndexList, SettingsIndexRow } from '../../index';

const meta: Meta = { title: 'Components/SettingsIndexRow', component: SettingsIndexRow, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const noop = () => {};

export const Default: Story = {
  render: () => (
    <SettingsIndexList>
      <SettingsIndexRow icon="coins" title="Reporting currency" description="Every order total is also stamped in this currency." value="PLN" tone="success" caption="NBP table A" action={{ label: 'Change', to: '/settings/currency' }} />
      <SettingsIndexRow icon="sliders" title="Sync pacing" description="How hard OpenLinker works your shop's catalogue." value="Default" tone="neutral" action={{ label: 'Adjust', onClick: noop }} />
      <SettingsIndexRow icon="document" title="Sales documents" description="Which document an order gets." value="2 markets unconfigured" tone="warning" dot action={{ label: 'Review', to: '/settings/sales-documents' }} />
    </SettingsIndexList>
  ),
};
export const ValueStates: Story = {
  render: () => (
    <SettingsIndexList>
      <SettingsIndexRow icon="mail" title="Mailer" description="Outgoing email transport." valueState="loading" />
      <SettingsIndexRow icon="key" title="MCP tokens" description="Agent access tokens." valueState="error" stateText="Could not load tokens" />
    </SettingsIndexList>
  ),
};
export const Locked: Story = {
  render: () => (
    <SettingsIndexList>
      <SettingsIndexRow icon="users" title="Who decides" description="Which system decides stock, sourcing and returns." value="OpenLinker" tone="muted" locked />
    </SettingsIndexList>
  ),
};
export const PendingList: Story = {
  render: () => (
    <SettingsIndexList pending>
      <SettingsIndexRow icon="pin" title="Locations" description="Warehouses stock is routed from." value="1 active" tone="info" />
    </SettingsIndexList>
  ),
};
