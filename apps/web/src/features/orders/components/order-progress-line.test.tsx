/**
 * `OrderProgressLine` unit tests (#4286, #4542).
 *
 * The line shows only the steps that apply to the order, and the current step is
 * the first one not done.
 */
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { OrderProgressLine, type OrderProgressInput } from './order-progress-line';
import { renderWithProviders } from '../../../test/test-utils';

const base: OrderProgressInput = {
  placedAt: '2026-01-01T00:00:00.000Z',
  paymentStatus: 'paid',
  paymentMethod: 'online',
  syncedCount: 1,
  syncTotal: 1,
  packedAt: null,
  shipmentStatuses: [],
  toPickupPoint: false,
};

interface RenderedStep { label: string; state: string; detail: string | null; current: boolean }

function render(input: Partial<OrderProgressInput>): RenderedStep[] {
  const { container } = renderWithProviders(<OrderProgressLine input={{ ...base, ...input }} />);
  return Array.from(container.querySelectorAll('li')).map((li) => ({
    label: li.querySelector('.order-progress__label')?.textContent ?? '',
    state: /--(done|current|todo)/.exec(li.className)?.[1] ?? '',
    detail: li.querySelector('.order-progress__detail')?.textContent ?? null,
    current: li.getAttribute('aria-current') === 'step',
  }));
}

const labels = (steps: RenderedStep[]): string[] => steps.map((s) => s.label);
const currentLabel = (steps: RenderedStep[]): string | undefined => steps.find((s) => s.current)?.label;

describe('OrderProgressLine', () => {
  afterEach(cleanup);

  it('should show all six steps when every one applies', () => {
    expect(labels(render({}))).toEqual(['Placed', 'Paid', 'Sent to shops', 'Packed', 'Shipped', 'Delivered']);
  });

  it('should leave out sent to shops when the order has no destination shop', () => {
    expect(labels(render({ syncedCount: 0, syncTotal: 0 }))).not.toContain('Sent to shops');
  });

  it('should keep a partly sent destination step as the current step when a later step is done', () => {
    const steps = render({ syncedCount: 1, syncTotal: 2, shipmentStatuses: ['dispatched'] });
    expect(currentLabel(steps)).toBe('Sent to shops');
    expect(steps.find((s) => s.label === 'Sent to shops')?.detail).toBe('1 of 2 sent');
  });

  it('should leave out paid when the source reports no payment status', () => {
    expect(labels(render({ paymentStatus: undefined, paymentMethod: 'unknown' }))).not.toContain('Paid');
  });

  it('should make paid the current step while a transfer is awaited', () => {
    const steps = render({ paymentStatus: 'awaiting', paymentMethod: 'bank_transfer' });
    expect(currentLabel(steps)).toBe('Paid');
    expect(steps[1].detail).toBe('Awaiting payment');
  });

  it('should move paid to the end and never mark it current when the order is cash on delivery', () => {
    const steps = render({ paymentStatus: 'cod', paymentMethod: 'cash_on_delivery', shipmentStatuses: ['delivered'] });
    expect(labels(steps).at(-1)).toBe('Paid on delivery');
    expect(labels(steps)).not.toContain('Paid');
    expect(steps.some((s) => s.current)).toBe(false);
  });

  it('should treat a cash-on-delivery payment method as cash on delivery even without a status', () => {
    expect(labels(render({ paymentStatus: undefined, paymentMethod: 'cash_on_delivery' })).at(-1)).toBe('Paid on delivery');
  });

  it('should not count a label alone as shipped', () => {
    const steps = render({ shipmentStatuses: ['generated'] });
    const shipped = steps.find((s) => s.label === 'Shipped');
    expect(shipped?.state).not.toBe('done');
    expect(shipped?.detail).toBe('Label ready');
    expect(currentLabel(steps)).toBe('Packed');
  });

  it('should count packed as done when the parcel left without the pack bench', () => {
    const packed = render({ shipmentStatuses: ['in-transit'] }).find((s) => s.label === 'Packed');
    expect(packed?.state).toBe('done');
    expect(packed?.detail).toBe('Packed outside the pack bench');
  });

  it('should not count delivered while another parcel is still on its way', () => {
    const steps = render({ shipmentStatuses: ['delivered', 'in-transit'] });
    expect(steps.find((s) => s.label === 'Delivered')?.state).toBe('current');
  });

  it('should name the last step picked up for a pickup point', () => {
    expect(labels(render({ toPickupPoint: true })).at(-1)).toBe('Picked up');
  });

  it('should show the routed example order with no gap', () => {
    const steps = render({ syncedCount: 0, syncTotal: 0, shipmentStatuses: ['generated'], toPickupPoint: true });
    expect(labels(steps)).toEqual(['Placed', 'Paid', 'Packed', 'Shipped', 'Picked up']);
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'current', 'todo', 'todo']);
  });

  it('should mark exactly one current step for a fresh order', () => {
    const steps = render({ syncedCount: 0, paymentStatus: 'awaiting' });
    expect(steps.filter((s) => s.current)).toHaveLength(1);
    expect(currentLabel(steps)).toBe('Paid');
  });
});
