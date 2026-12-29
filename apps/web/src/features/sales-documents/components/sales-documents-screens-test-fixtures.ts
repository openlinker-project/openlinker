/**
 * Fixtures shared by the countries, connections, batches and gifts screen tests (#4437).
 *
 * @module features/sales-documents/components
 */
import { sampleConnection } from '../../../test/test-utils';
import type { SessionUser } from '../../../shared/auth/session.types';
import type { Connection } from '../../connections';

export function connection(over: Partial<Connection> & { id: string }): Connection {
  return { ...sampleConnection, config: {}, ...over };
}

/** A shop channel bringing orders. */
export const SHOP = connection({ id: 'shop', name: 'sklep.pl', platformType: 'prestashop' });

/** An invoice provider issuing by the Issue button. */
export const BIURO = connection({
  id: 'biuro',
  name: 'Biuro Nowak',
  platformType: 'infakt',
  enabledCapabilities: ['Invoicing'],
  config: { invoicing: { triggerModel: 'manual' } },
});

/** A provider issuing both kinds, automatically after payment. */
export const KASA = connection({
  id: 'kasa',
  name: 'Kasa sklep',
  platformType: 'eparagony',
  enabledCapabilities: ['Fiscalization', 'Invoicing'],
  config: { invoicing: { triggerModel: 'auto-on-paid' } },
});

export const VIEWER: SessionUser = {
  id: 'u_viewer',
  username: 'viewer',
  email: 'viewer@example.com',
  role: 'viewer',
  permissions: [],
  analyticsConsent: true,
};
