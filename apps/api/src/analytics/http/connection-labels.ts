/**
 * Connection labels for CSV exports (#3589): the platform and connection name
 * the on-screen tables show, resolved with ONE list read per export.
 *
 * @module apps/api/src/analytics/http
 */
import type { IConnectionService } from '../../integrations/application/interfaces/connection.service.interface';

export interface ConnectionLabel {
  readonly platform: string;
  readonly name: string;
}

export type ConnectionLabels = ReadonlyMap<string, ConnectionLabel>;

// Brand spellings the plain capitalisation below would get wrong. The browser
// keeps its own copy in each plugin's `displayName`; this one serves files only.
const PLATFORM_LABELS: Readonly<Record<string, string>> = {
  prestashop: 'PrestaShop',
  woocommerce: 'WooCommerce',
  'subiekt-gt': 'Subiekt GT',
  'subiekt-nexo': 'Subiekt nexo',
  infakt: 'inFakt',
  ksef: 'KSeF',
  inpost: 'InPost',
  'dpd-polska': 'DPD Polska',
  dhl: 'DHL Parcel Polska',
  openlinker: 'OpenLinker',
};

function platformLabel(platformType: string): string {
  const known = PLATFORM_LABELS[platformType];
  if (known !== undefined) return known;
  return platformType.length === 0
    ? platformType
    : platformType.charAt(0).toUpperCase() + platformType.slice(1);
}

export async function loadConnectionLabels(
  connections: Pick<IConnectionService, 'list'>
): Promise<ConnectionLabels> {
  const all = await connections.list();
  return new Map(
    all.map((c): [string, ConnectionLabel] => [
      c.id,
      { platform: platformLabel(c.platformType), name: c.name },
    ])
  );
}

/** `channel` = platform, `connection` = name; a connection that no longer exists reads Unknown / its id. */
export function channelCells(
  labels: ConnectionLabels,
  connectionId: string
): { channel: string; connection: string } {
  const label = labels.get(connectionId);
  return label === undefined
    ? { channel: 'Unknown', connection: connectionId }
    : { channel: label.platform, connection: label.name };
}

/** Column-header suffix that stays unambiguous when two connections share a name. */
export function connectionHeaderLabel(labels: ConnectionLabels, connectionId: string): string {
  const label = labels.get(connectionId);
  return label === undefined ? connectionId : `${label.name} (${label.platform})`;
}
