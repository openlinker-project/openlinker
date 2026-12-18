// Ported from libs/ui/src/components/settings-page-frame/settings-page-frame.stories.tsx (the design book) for design-sync.
import { Button, SettingsPageFrame } from '@openlinker/ui';


const sections = [
  { id: 'budget', label: 'Budgets', title: 'Sweep budgets', children: <p>Catalogue sweep: 500 products per run.</p> },
  { id: 'audit', label: 'Audit', title: 'Deletion audit', children: <p>Runs hourly. Cannot be disabled here.</p> },
];

export const Default = () => (
    <SettingsPageFrame backTo={{ to: '/settings', label: 'Settings' }} title="Sync pacing" short="Sync pacing" sections={sections} actions={<Button tone="primary">Save</Button>} />
  );
export const WithHeaderExtra = () => (
    <SettingsPageFrame backTo={{ to: '/settings', label: 'Settings' }} headerExtra={<span className="text-muted">Values set by env on the worker may differ.</span>} title="Sync pacing" short="Sync pacing" sections={sections} />
  );
