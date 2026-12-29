// Ported from libs/ui/src/components/settings-facts-bar/settings-facts-bar.stories.tsx (the design book) for design-sync.
import { SettingsFactsBar } from '@openlinker/ui';


export const Default = () => (
    <SettingsFactsBar
      facts={[
        { id: 'currency', label: 'Reporting currency', value: 'PLN' },
        { id: 'source', label: 'Rate source', value: 'NBP table A' },
        { id: 'adapter', label: 'Adapter', value: 'allegro.publicapi.v1', mono: true },
      ]}
    />
  );
export const WideWithNote = () => (
    <SettingsFactsBar
      facts={[
        { id: 'budget', label: 'Sweep budget', value: '500 per run', note: 'Default' },
        { id: 'cadence', label: 'Deletion audit', value: '0 * * * *', mono: true, wide: true, note: 'Applies at the next scheduler start' },
      ]}
    />
  );
