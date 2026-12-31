import { readBaselinkerUnits } from '../baselinker-stock.policy';

describe('readBaselinkerUnits', () => {
  it('should add up every warehouse when none is chosen', () => {
    expect(readBaselinkerUnits({ bl_1: 7, bl_2: '5' }, { bl_1: 2 }, null)).toEqual({
      ok: true,
      units: { quantity: 12, reserved: 2, available: 10 },
    });
  });

  it('should read only the chosen warehouse', () => {
    expect(readBaselinkerUnits({ bl_1: 7, bl_2: 5 }, { bl_1: 2, bl_2: 1 }, 'bl_2')).toEqual({
      ok: true,
      units: { quantity: 5, reserved: 1, available: 4 },
    });
  });

  it('should reserve nothing when reservations are absent or do not name the warehouse', () => {
    expect(readBaselinkerUnits({ bl_1: 3 }, undefined, 'bl_1')).toMatchObject({ units: { available: 3 } });
    expect(readBaselinkerUnits({ bl_1: 3 }, [], null)).toMatchObject({ units: { reserved: 0 } });
    expect(readBaselinkerUnits({ bl_1: 3 }, { bl_2: 9 }, 'bl_1')).toMatchObject({ units: { available: 3 } });
  });

  it('should never report fewer than 0 units for sale', () => {
    expect(readBaselinkerUnits({ bl_1: 1 }, { bl_1: 4 }, null)).toMatchObject({
      units: { quantity: 1, reserved: 4, available: 0 },
    });
    expect(readBaselinkerUnits({ bl_1: -2 }, undefined, null)).toMatchObject({ units: { quantity: 0 } });
  });

  it('should keep a stock of 0 apart from no stock at all', () => {
    expect(readBaselinkerUnits({ bl_1: 0 }, undefined, null)).toMatchObject({ ok: true });
    expect(readBaselinkerUnits([], undefined, null)).toEqual({ ok: false, reason: 'no-stock' });
    expect(readBaselinkerUnits(undefined, undefined, 'bl_1')).toEqual({ ok: false, reason: 'no-stock' });
  });

  it('should say when the chosen warehouse is not in the stock Base sends', () => {
    expect(readBaselinkerUnits({ bl_1: 3 }, undefined, 'bl_9')).toEqual({
      ok: false,
      reason: 'warehouse-missing',
    });
  });
});
