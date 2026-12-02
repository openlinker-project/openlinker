/**
 * Packing Rules Tile
 *
 * The `SettingsPage` entry point for `/settings/packing/rules`.
 *
 * **Deliberately NOT locked for a read-only role**, the `WhoDecidesTile`
 * reasoning: an operator and a viewer can read connections, so they can read
 * the packing rules, and the write controls inside the page are what
 * `useWriteAccess('connections:write')` gates. `settings-page.test.tsx` pins it.
 *
 * @module features/packing-rules/components
 */
import type { ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import { SettingsIndexRow } from '../../../shared/ui/settings-index-row';

export function PackingRulesTile(): ReactElement {
  const copy = useMessages('packing-rules').tile;
  return (
    <SettingsIndexRow
      icon="sliders"
      title={copy.title}
      description={copy.description}
      action={{ label: copy.linkLabel, to: '/settings/packing/rules' }}
      data-tour="settings-packing"
    />
  );
}
