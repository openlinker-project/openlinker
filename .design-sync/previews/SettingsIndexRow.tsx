// Ported from libs/ui/src/components/settings-index-row/settings-index-row.stories.tsx (the design book) for design-sync.
import { SettingsIndexList, SettingsIndexRow } from '@openlinker/ui';


const noop = () => {};

export const Default = () => (
    <SettingsIndexList>
      <SettingsIndexRow icon="coins" title="Reporting currency" description="Every order total is also stamped in this currency." value="PLN" tone="success" caption="NBP table A" action={{ label: 'Change', to: '/settings/currency' }} />
      <SettingsIndexRow icon="sliders" title="Sync pacing" description="How hard OpenLinker works your shop's catalogue." value="Default" tone="neutral" action={{ label: 'Adjust', onClick: noop }} />
      <SettingsIndexRow icon="document" title="Sales documents" description="Which document an order gets." value="2 markets unconfigured" tone="warning" dot action={{ label: 'Review', to: '/settings/sales-documents' }} />
    </SettingsIndexList>
  );
export const ValueStates = () => (
    <SettingsIndexList>
      <SettingsIndexRow icon="mail" title="Mailer" description="Outgoing email transport." valueState="loading" />
      <SettingsIndexRow icon="key" title="MCP tokens" description="Agent access tokens." valueState="error" stateText="Could not load tokens" />
    </SettingsIndexList>
  );
export const Locked = () => (
    <SettingsIndexList>
      <SettingsIndexRow icon="users" title="Who decides" description="Which system decides stock, sourcing and returns." value="OpenLinker" tone="muted" locked />
    </SettingsIndexList>
  );
export const PendingList = () => (
    <SettingsIndexList pending>
      <SettingsIndexRow icon="pin" title="Locations" description="Warehouses stock is routed from." value="1 active" tone="info" />
    </SettingsIndexList>
  );
