import { JobTypeValues } from './sync-job.types';
import {
  SCHEDULED_JOB_TYPES_BY_CAPABILITY,
  jobTypesToDiscardOnCapabilityOff,
} from './capability-scheduled-job-types.types';

describe('jobTypesToDiscardOnCapabilityOff (#4460)', () => {
  it('should discard the offer jobs when OfferManager is switched off', () => {
    const discard = jobTypesToDiscardOnCapabilityOff(['OfferManager'], ['OrderSource']);

    expect(discard).toEqual(
      expect.arrayContaining([
        'marketplace.offers.sync',
        'marketplace.offer.statusSync',
        'marketplace.offerQuantity.reconcile',
      ])
    );
    expect(discard).not.toContain('marketplace.orders.poll');
  });

  it('should keep a job type another still-enabled capability also schedules', () => {
    const discard = jobTypesToDiscardOnCapabilityOff(['OfferManager'], ['ProductPublisher']);

    expect(discard).not.toContain('marketplace.offer.pauseStaleSweep');
    expect(discard).not.toContain('destination.taxonomy.sync');
    expect(discard).toContain('marketplace.offers.sync');
  });

  it('should discard nothing for a capability with no scheduled work', () => {
    expect(jobTypesToDiscardOnCapabilityOff(['NotACapability'], [])).toEqual([]);
  });

  it('should not list a job no capability gates', () => {
    // The Subiekt sweep resolves its adapter with getAdapter and its task has no
    // requiredCapability, so it runs with every role off and must not be dropped.
    expect(Object.values(SCHEDULED_JOB_TYPES_BY_CAPABILITY).flat()).not.toContain(
      'subiekt.bridge.reachabilitySweep'
    );
  });

  it('should only list real job types', () => {
    for (const jobTypes of Object.values(SCHEDULED_JOB_TYPES_BY_CAPABILITY)) {
      for (const jobType of jobTypes) {
        expect(JobTypeValues).toContain(jobType);
      }
    }
  });
});
