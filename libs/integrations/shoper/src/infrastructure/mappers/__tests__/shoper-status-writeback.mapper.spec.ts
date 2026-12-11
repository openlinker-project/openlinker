import type { ShoperOrderStatusEntry } from '../../../domain/types/shoper-order-status.types';
import {
  pickShoperWritebackStatus,
  planShoperDispatchedStatus,
  planShoperStatusWriteback,
} from '../shoper-status-writeback.mapper';

const status = (statusId: string, type: number, label: string, active?: boolean): ShoperOrderStatusEntry => ({
  statusId,
  type,
  labels: [label],
  ...(active === undefined ? {} : { active }),
});

describe('shoper-status-writeback.mapper', () => {
  describe('pickShoperWritebackStatus', () => {
    const STATUSES = [
      status('1', 1, 'złożone'),
      status('2', 2, 'przyjęte', false),
      status('3', 2, 'w realizacji'),
      status('6', 4, 'zwrócone'),
      status('8', 4, 'odrzucone'),
    ];

    it('should pick the first active in-progress status', () => {
      expect(pickShoperWritebackStatus(STATUSES, 'in-progress')).toBe('3');
    });

    it('should pick the first active not-completed status that is not a refund or a return', () => {
      expect(pickShoperWritebackStatus(STATUSES, 'cancelled')).toBe('8');
    });

    it('should answer null when the shop lists none', () => {
      expect(pickShoperWritebackStatus([status('6', 4, 'zwrócone')], 'cancelled')).toBeNull();
      expect(pickShoperWritebackStatus([status('2', 2, 'przyjęte', false)], 'in-progress')).toBeNull();
    });
  });

  describe('planShoperStatusWriteback', () => {
    it.each([
      [1, 'write'],
      [2, 'write'],
      [3, 'refused'],
      [4, 'already-applied'],
    ])('should plan a cancellation of a type-%i order as %s', (type, kind) => {
      expect(planShoperStatusWriteback({ type, labels: [] }, 'cancelled').kind).toBe(kind);
    });

    it.each([
      [1, 'write'],
      [2, 'already-applied'],
      [3, 'refused'],
      [4, 'refused'],
    ])('should plan an in-progress of a type-%i order as %s', (type, kind) => {
      expect(planShoperStatusWriteback({ type, labels: [] }, 'in-progress').kind).toBe(kind);
    });

    it('should write over a status the shop does not list', () => {
      expect(planShoperStatusWriteback(null, 'cancelled')).toEqual({ kind: 'write' });
      expect(planShoperStatusWriteback(null, 'in-progress')).toEqual({ kind: 'write' });
    });
  });

  describe('planShoperDispatchedStatus', () => {
    const SENT = status('7', 3, 'przesyłka wysłana');

    it.each([
      [1, 'write'],
      [2, 'write'],
      [3, 'write'],
      [4, 'refused'],
    ])('should plan moving a type-%i order to a type-3 status as %s', (type, kind) => {
      expect(planShoperDispatchedStatus(status('5', type, 'x'), SENT).kind).toBe(kind);
    });

    it('should leave an order already further along than the target where it is', () => {
      const inProgressTarget = status('3', 2, 'w realizacji');
      expect(planShoperDispatchedStatus(status('9', 3, 'zrealizowane'), inProgressTarget)).toEqual({
        kind: 'refused',
        reason: 'the order is already further along in the shop',
      });
    });

    it('should report an order already in the target status as applied', () => {
      expect(planShoperDispatchedStatus(status('7', 3, 'przesyłka wysłana'), SENT)).toEqual({
        kind: 'already-applied',
      });
    });

    it('should write over a status the shop does not list', () => {
      expect(planShoperDispatchedStatus(null, SENT)).toEqual({ kind: 'write' });
    });
  });
});
