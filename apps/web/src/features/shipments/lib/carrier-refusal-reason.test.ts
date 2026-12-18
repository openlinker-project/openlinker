import { describe, expect, it } from 'vitest';

import { describeCarrierRefusal } from './carrier-refusal-reason';

const copy = {
  pickupPointMissing: 'Pickup point {id} does not exist at the carrier.',
  pickupPointMissingNoId: 'The pickup point does not exist at the carrier.',
  pickupPointMissingFix: 'Change the pickup point.',
  missingService: 'No carrier service is chosen.',
  missingServiceFix: 'Choose the service on the shipping rule.',
  preflightFix: 'Fix it and generate again.',
};

describe('describeCarrierRefusal', () => {
  it('should name the refused point as the carrier\'s refusal', () => {
    expect(describeCarrierRefusal('target_point', 'GIT01D', copy)).toEqual({
      reason: 'Pickup point GIT01D does not exist at the carrier.',
      fix: 'Change the pickup point.',
      own: false,
    });
  });

  it('should say OpenLinker refused, and what to set, when no service is chosen', () => {
    expect(describeCarrierRefusal('preflight.missing-service', null, copy, 'Choose a Furgonetka carrier service')).toEqual({
      reason: 'No carrier service is chosen.',
      fix: 'Choose the service on the shipping rule.',
      own: true,
    });
  });

  it('should use OpenLinker\'s own message for any other preflight code', () => {
    expect(describeCarrierRefusal('preflight.missing-cod-iban', null, copy, 'Set the bank account for cash on delivery')).toEqual({
      reason: 'Set the bank account for cash on delivery.',
      fix: 'Fix it and generate again.',
      own: true,
    });
  });

  it('should give no sentence for an opaque carrier code', () => {
    expect(describeCarrierRefusal('api.http-400', null, copy, 'something')).toBeNull();
  });
});
