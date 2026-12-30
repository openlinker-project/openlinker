/**
 * Empik offer settings: tests
 *
 * @module features/listings/components/empik
 */
import { describe, expect, it } from 'vitest';

import {
  empikBulkConfigIsComplete,
  readEmpikConnectionOfferDefaults,
  readEmpikOfferSettings,
} from './empik-offer-settings';

describe('readEmpikOfferSettings', () => {
  it('should keep valid values and drop the rest', () => {
    expect(readEmpikOfferSettings({ leadTimeToShip: 2, logisticClass: 1 })).toEqual({
      leadTimeToShip: 2,
      logisticClass: '1',
    });
    expect(readEmpikOfferSettings({ leadTimeToShip: 31, logisticClass: ' ' })).toEqual({});
    expect(readEmpikOfferSettings(null)).toEqual({});
  });

  it('should read the connection defaults from offerDefaults', () => {
    expect(readEmpikConnectionOfferDefaults({ offerDefaults: { leadTimeToShip: 3 } })).toEqual({
      leadTimeToShip: 3,
    });
  });

  // #4273 - an explicit `undefined` must read exactly like the key being
  // absent, since clearing the lead time input writes it that way rather
  // than deleting the key.
  it('should drop an explicit undefined lead time, same as an absent one', () => {
    expect(
      readEmpikOfferSettings({ leadTimeToShip: undefined, logisticClass: '1' })
    ).toEqual({ logisticClass: '1' });
  });
});

describe('empikBulkConfigIsComplete', () => {
  it('should be complete only with a lead time and a logistic class', () => {
    expect(
      empikBulkConfigIsComplete({ platformParams: { leadTimeToShip: 0, logisticClass: '1' } })
    ).toBe(true);
    expect(empikBulkConfigIsComplete({ platformParams: { leadTimeToShip: 2 } })).toBe(false);
  });

  // #4273 - `EmpikBulkConfigSection` clears a stale value by writing
  // `leadTimeToShip: undefined` rather than removing the key; completeness
  // must not keep reading the batch as ready once that happens.
  it('should NOT read the batch as complete once a valid lead time is explicitly cleared', () => {
    expect(
      empikBulkConfigIsComplete({
        platformParams: { leadTimeToShip: undefined, logisticClass: '1' },
      })
    ).toBe(false);
  });
});
