import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import type { OrderRecord } from '../api/orders.types';
import { OrderCarrierLine, OrderShippingLine } from './order-shipping-line';

const order = (extra: object): OrderRecord =>
  ({ displayStatus: { kind: 'todo', reason: 'packed-no-label' }, ...extra }) as unknown as OrderRecord;

function text(node: React.ReactElement): string {
  return renderWithProviders(node).container.querySelector('.orders-shipping')?.textContent ?? '';
}

afterEach(cleanup);

describe('OrderShippingLine', () => {
  const packed = { packedAt: '2026-12-21T10:00:00.000Z' };

  it('should say the order is packed, and keep saying it when the parcel must not leave', () => {
    expect(text(<OrderShippingLine order={order(packed)} who={null} packedElsewhere={false} />)).toBe('Packed');
    cleanup();
    const held = order({ ...packed, displayStatus: { kind: 'hold', reason: 'held' } });
    expect(text(<OrderShippingLine order={held} who={null} packedElsewhere={false} />)).toBe('Packed');
  });

  it('should stay silent once the parcel left, or when the shop packs it', () => {
    const sent = order({ ...packed, displayStatus: { kind: 'sent', reason: 'handed-over' } });
    expect(text(<OrderShippingLine order={sent} who={null} packedElsewhere={false} />)).toBe('');
    cleanup();
    expect(text(<OrderShippingLine order={order(packed)} who={null} packedElsewhere />)).toBe('');
  });
});

describe('OrderCarrierLine', () => {
  it('should lower-case a plain word and keep a brand name', () => {
    expect(text(<OrderCarrierLine carrier="InPost" method="Kurier" />)).toBe('InPost · kurier');
    cleanup();
    expect(text(<OrderCarrierLine carrier="DPD" method="Allegro Kurier DPD" />)).toBe('DPD · Allegro Kurier DPD');
    cleanup();
    expect(text(<OrderCarrierLine carrier={null} method={null} />)).toBe('');
  });
});
