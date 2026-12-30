/**
 * Buyer Blocklist Settings Tile (#3599)
 *
 * The settings-index row that opens the buyer blocklist.
 *
 * @module apps/web/src/features/customers/components
 */
import type { ReactElement } from 'react';
import { SettingsIndexRow } from '@openlinker/ui';
import { useMessages, usePlural } from '../../../shared/i18n';
import { useBuyerBlocklistQuery } from '../hooks/use-buyer-blocklist';

export function BuyerBlocklistSettingsTile({ locked = false }: { locked?: boolean }): ReactElement {
  const copy = useMessages('buyer-blocklist').tile;
  const plural = usePlural();
  const entries = useBuyerBlocklistQuery(!locked).data;
  return (
    <SettingsIndexRow
      icon="blocklist"
      locked={locked}
      title={copy.title}
      description={copy.description}
      value={entries ? plural(entries.length, copy.count) : undefined}
      tone="neutral"
      action={{ label: copy.open, to: '/settings/buyer-blocklist' }}
    />
  );
}
