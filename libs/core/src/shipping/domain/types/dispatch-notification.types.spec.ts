import { readTrackingNoticeMoment } from './dispatch-notification.types';

describe('readTrackingNoticeMoment', () => {
  it('should read on-label when the channel opted in', () => {
    expect(readTrackingNoticeMoment({ shipping: { trackingNoticeMoment: 'on-label' } })).toBe(
      'on-label'
    );
  });

  it.each([
    ['an absent config', undefined],
    ['a null config', null],
    ['no shipping namespace', {}],
    ['a non-object namespace', { shipping: 'on-label' }],
    ['an array namespace', { shipping: ['on-label'] }],
    ['an absent key', { shipping: {} }],
    ['an unknown value', { shipping: { trackingNoticeMoment: 'on-click' } }],
    ['a wrongly cased value', { shipping: { trackingNoticeMoment: 'ON-LABEL' } }],
    ['the explicit default', { shipping: { trackingNoticeMoment: 'on-handover' } }],
  ])('should default to on-handover when given %s', (_label, config) => {
    expect(readTrackingNoticeMoment(config as Parameters<typeof readTrackingNoticeMoment>[0])).toBe(
      'on-handover'
    );
  });
});
