// Ported from libs/ui/src/components/settings-page-template/settings-page-template.stories.tsx (the design book) for design-sync.
import { Button, SettingsPageTemplate } from '@openlinker/ui';
import type { SettingsPageSection } from '@openlinker/ui';


const sections: SettingsPageSection[] = [
  { id: 'currency', label: 'Currency', title: 'Reporting currency', hint: 'Changing it does not restate past orders.', children: <p>PLN, rates from NBP table A.</p> },
  { id: 'coverage', label: 'Coverage', title: 'Coverage', children: <p>12 orders in EUR have no stamped rate yet.</p> },
];

export const Default = () => (
    <SettingsPageTemplate eyebrow="Settings" title="Currency" short="Currency" description="How order totals are expressed across currencies." sections={sections} actions={<Button tone="primary">Save</Button>} />
  );
export const SingleColumn = () => <SettingsPageTemplate title="Currency" short="Currency" singleColumn sections={sections} />;
export const ReadOnly = () => <SettingsPageTemplate title="Currency" short="Currency" readOnly sections={sections} />;
