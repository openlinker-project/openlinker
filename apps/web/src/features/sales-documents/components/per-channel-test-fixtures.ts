/**
 * Per-channel screens - test fixtures (#4437)
 *
 * The mockup's "per channel" scenario: two sales channels, two issuing connections, an Allegro and
 * an Erli invoice rule, and a cash-on-delivery draft that collides with the Allegro one.
 */
import type { Connection } from '../../connections';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import type {
  SalesDocumentConditionInput,
  SalesDocumentCountryDefault,
} from '../api/sales-document-rules.types';
import type { Session, SessionUser } from '../../../shared/auth/session.types';
import { PermissionValues } from '../../../shared/auth/session.types';
import type { SessionAdapter } from '../../../shared/auth/session-adapter';

const connection = (
  id: string,
  name: string,
  platformType: string,
  capabilities: string[],
  extra: Partial<Connection> = {}
): Connection => ({
  id,
  name,
  platformType,
  status: 'active',
  config: {},
  credentialsBacked: true,
  enabledCapabilities: capabilities,
  supportedCapabilities: capabilities,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...extra,
});

export const ALLEGRO = connection('allegro', 'Sklep główny', 'allegro', ['OrderSource']);
export const ERLI = connection('erli', 'erli-outlet', 'erli', ['OrderSource']);
export const KASA = connection('kasa', 'Kasa sklep', 'eparagony', ['Invoicing', 'Fiscalization']);
export const BIURO = connection('biuro', 'Biuro Nowak', 'infakt', ['Invoicing']);
export const CONNECTIONS: Connection[] = [ALLEGRO, ERLI, KASA, BIURO];

export const channelCond = (...ids: string[]): SalesDocumentConditionInput => ({
  field: 'sourceConnection',
  op: 'in',
  values: ids,
});
export const TAX_YES: SalesDocumentConditionInput = {
  field: 'buyerHasTaxId',
  op: 'eq',
  boolValue: true,
};
export const COD: SalesDocumentConditionInput = {
  field: 'paymentMethod',
  op: 'in',
  values: ['cash_on_delivery'],
};

export function makeRule(
  id: string,
  conditions: SalesDocumentConditionInput[],
  extra: Partial<SalesDocumentChannelRule> = {}
): SalesDocumentChannelRule {
  return {
    id,
    country: 'PL',
    conditions,
    documentKind: 'invoice',
    connectionId: 'kasa',
    effectiveFrom: '2026-11-01T00:00:00.000Z',
    effectiveTo: null,
    provenance: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    status: 'active',
    overlapsWith: [],
    ...extra,
  };
}

export const RULE_ALLEGRO = makeRule('a1', [channelCond('allegro'), TAX_YES], { overlapsWith: [] });
export const RULE_ERLI = makeRule('a2', [channelCond('erli'), TAX_YES], { connectionId: 'biuro' });
export const RULE_COD_DRAFT = makeRule('a5', [channelCond('allegro', 'erli'), COD], {
  documentKind: 'fiscal-receipt',
  status: 'draft',
  overlapsWith: ['a1'],
});
export const AFTER_RULES = [RULE_ALLEGRO, RULE_ERLI, RULE_COD_DRAFT];

export const PL_DEFAULT: SalesDocumentCountryDefault = {
  id: 'd1',
  country: 'PL',
  mode: 'document',
  documentKind: 'fiscal-receipt',
  connectionId: 'kasa',
};
export const WORLD_DEFAULT: SalesDocumentCountryDefault = {
  id: 'd2',
  country: '*',
  mode: 'document',
  documentKind: 'invoice',
  connectionId: 'kasa',
};

export function sessionAs(role: 'admin' | 'operator' | 'viewer'): SessionAdapter {
  const user: SessionUser = {
    id: `user_${role}`,
    username: role,
    email: `${role}@example.com`,
    role,
    permissions:
      role === 'admin'
        ? [...PermissionValues]
        : PermissionValues.filter((p) => !p.endsWith(':write')),
    analyticsConsent: true,
  };
  return {
    async getSession(): Promise<Session> {
      return { status: 'authenticated', accessToken: 'token', user };
    },
    async getAccessToken(): Promise<string> {
      return 'token';
    },
    async persistSession(): Promise<void> {},
    async clearSession(): Promise<void> {},
  };
}
