/**
 * InPost Von Halsky Claim Fixtures
 *
 * Claims in the shape of InPost's specification 1.7.12. No claim was made on
 * Stage yet, so these are not recorded answers. Every person, email and phone is
 * invented.
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import { pln } from './vonhalsky-order.fixture';
import { BUYER_EMAIL, returnedUnit } from './vonhalsky-return.fixture';

type Json = Record<string, unknown>;

export const CLAIM_ID = '9b1c1f0a-2f0b-4b5d-8d0a-0e6a4b2c0009';
export const CLAIM_EXTERNAL_ID = `claim:VH-1001:${CLAIM_ID}`;

export const CLAIM_REASONS = [
  { id: 'claim-reason-1', code: 'NO_DEFECT', description: 'Brak wady' },
  { id: 'claim-reason-2', code: 'OTHER', description: null },
];

/** A row of `GET /claims`. */
export function claimRow(overrides: Json = {}): Json {
  return {
    claimId: CLAIM_ID,
    displayId: 'RE-1',
    relatedOrder: { orderId: 'VH-1001' },
    state: 'NEW',
    createdAt: '2026-12-29T12:00:00.000Z',
    ...overrides,
  };
}

/** `GET /orders/{orderId}/claims/{claimId}`. */
export function claimDetail(resolution = 'REFUND', overrides: Json = {}): Json {
  return {
    ...claimRow(),
    claimant: {
      firstName: 'Anna',
      lastName: 'Testowa',
      email: BUYER_EMAIL,
      phoneNumber: '+48500100200',
    },
    specification: {
      requestedResolution: resolution,
      issueDescription: 'Podeszwa się odkleja',
      claimType: { id: 'type-1', description: 'Wada produktu' },
    },
    claimValue: pln(49.99),
    financialClaim: null,
    decisionDueDate: '2027-01-12T12:00:00.000Z',
    expiresAt: '2027-01-12T23:59:59.000Z',
    orderLines: [returnedUnit()],
    ...overrides,
  };
}
