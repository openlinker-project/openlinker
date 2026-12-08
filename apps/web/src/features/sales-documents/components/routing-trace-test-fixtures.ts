/**
 * Routing trace - test fixtures (#4437 S7)
 *
 * One Polish Allegro order with a tax number, and the trace of the Allegro invoice rule deciding it.
 */
import type {
  SalesDocumentOrderFacts,
  SalesDocumentRoutingTrace,
  SalesDocumentTraceRule,
} from '../api/sales-document-channel.types';

export const FACTS: SalesDocumentOrderFacts = {
  country: 'PL',
  sourceConnectionId: 'allegro',
  buyerHasTaxId: true,
  totalGross: '412.00',
  currency: 'PLN',
  paymentMethod: 'online',
  placedAt: '2026-12-04T10:00:00.000Z',
};

export const hitAllegro: SalesDocumentTraceRule = {
  ruleId: 'a1',
  scope: 'country',
  inForce: true,
  matched: true,
  conditions: [
    { index: 0, field: 'sourceConnection', result: 'yes' },
    { index: 1, field: 'buyerHasTaxId', result: 'yes' },
  ],
};
const missErli: SalesDocumentTraceRule = {
  ruleId: 'a2',
  scope: 'country',
  inForce: true,
  matched: false,
  conditions: [
    { index: 0, field: 'sourceConnection', result: 'no' },
    { index: 1, field: 'buyerHasTaxId', result: 'yes' },
  ],
};

export const ROUTED: SalesDocumentRoutingTrace = {
  decision: { kind: 'route', documentKind: 'invoice', connectionId: 'kasa', ruleId: 'a1' },
  tier: 'rule',
  restOfWorldSkipped: true,
  rules: [hitAllegro, missErli],
};

