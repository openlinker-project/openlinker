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
  codToCollect: null,
  shipmentStatuses: [],
  toPickupPoint: false,
  cancelled: false,
  held: false,
};

interface RenderedStep { label: string; state: string; detail: string | null; current: boolean }

function render(input: Partial<OrderProgressInput>): RenderedStep[] {
  const { container } = renderWithProviders(<OrderProgressLine input={{ ...base, ...input }} />);
  return Array.from(container.querySelectorAll('li')).map((li) => ({
    label: li.querySelector('.order-progress__label')?.textContent ?? '',
    state: /--(done|current|todo|stopped)/.exec(li.className)?.[1] ?? '',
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

  it('should join payment to the last step when the order is cash on delivery', () => {
    const steps = render({ paymentStatus: 'cod', paymentMethod: 'cash_on_delivery', codToCollect: { amount: '724.95', currency: 'PLN' } });
    expect(labels(steps)).not.toContain('Paid');
    expect(labels(steps).at(-1)).toBe('Delivered and paid');
    expect(steps.at(-1)?.detail).toMatch(/^Cash on delivery .*724\.95/);
  });

  it('should complete the cash-on-delivery step when the parcel is delivered to a pickup point', () => {
    const steps = render({ paymentStatus: 'cod', shipmentStatuses: ['delivered'], toPickupPoint: true });
    expect(steps.at(-1)).toMatchObject({ label: 'Picked up and paid', state: 'done' });
    expect(steps.some((s) => s.current)).toBe(false);
  });

  it('should treat a cash-on-delivery payment method as cash on delivery even without a status', () => {
    expect(labels(render({ paymentStatus: undefined, paymentMethod: 'cash_on_delivery' })).at(-1)).toBe('Delivered and paid');
  });

  it('should keep paid done and say refunded after a refund', () => {
    const paid = render({ paymentStatus: 'refunded' }).find((s) => s.label === 'Paid');
    expect(paid).toMatchObject({ state: 'done', detail: 'Refunded' });
  });

  it('should keep the paid step and say refunded when a cash-on-delivery order is refunded', () => {
    const steps = render({ paymentStatus: 'refunded', paymentMethod: 'cash_on_delivery' });
    expect(steps.find((s) => s.label === 'Paid')).toMatchObject({ state: 'done', detail: 'Refunded' });
    expect(labels(steps).at(-1)).toBe('Delivered');
  });

  it('should end a cancelled order on a stopped cancelled step with nothing current', () => {
    const steps = render({ cancelled: true, syncedCount: 0, syncTotal: 0 });
    expect(labels(steps)).toEqual(['Placed', 'Paid', 'Cancelled']);
    expect(steps.at(-1)?.state).toBe('stopped');
    expect(steps.some((s) => s.current)).toBe(false);
  });

  it('should say on hold on the step the order waits at', () => {
    const steps = render({ held: true, syncedCount: 0, syncTotal: 0 });
    expect(steps.find((s) => s.current)).toMatchObject({ label: 'Packed', detail: 'On hold' });
  });

  it('should report a failed label on the shipped step', () => {
    expect(render({ shipmentStatuses: ['failed'] }).find((s) => s.label === 'Shipped')?.detail).toBe('Label failed');
  });

  it('should ignore a cancelled label next to a parcel on its way', () => {
    expect(render({ shipmentStatuses: ['cancelled', 'in-transit'] }).find((s) => s.label === 'Shipped')?.state).toBe('done');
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
    const delivered = render({ shipmentStatuses: ['delivered', 'in-transit'] }).find((s) => s.label === 'Delivered');
    expect(delivered).toMatchObject({ state: 'current', detail: '1 of 2 delivered' });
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
