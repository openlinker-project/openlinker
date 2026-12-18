/**
 * DHL Tracking Mapper - unit tests
 *
 * Every mapped status code, the unknown-code fallback (never throws), the
 * terminal-precedence fold and Warsaw-local timestamps. The sandbox returns
 * no events, so the recorded fixture covers only the empty case.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/mappers/__tests__
 */
import { XMLParser } from 'fast-xml-parser';
import { loadFixture } from '../../../__tests__/fixtures/load-fixture';
import type { DhlTrackEvent, DhlTrackResult } from '../../../domain/types/dhl-soap.types';
import { DHL_TRACKING_STATUS_MAP, toTrackingSnapshot } from '../dhl-tracking.mapper';

function result(events: DhlTrackEvent[]): DhlTrackResult {
  return { shipmentId: '90041425303', events: { item: events } };
}

describe('toTrackingSnapshot', () => {
  it('should report generated for the recorded sandbox response with no events', () => {
    const parsed = new XMLParser({
      removeNSPrefix: true,
      ignoreAttributes: true,
      parseTagValue: false,
      isArray: (name: string): boolean => name === 'item',
    }).parse(loadFixture('resp-track-90041425303.xml')) as {
      Envelope: { Body: { getTrackAndTraceInfoResponse: { getTrackAndTraceInfoResult: DhlTrackResult } } };
    };

    expect(toTrackingSnapshot(parsed.Envelope.Body.getTrackAndTraceInfoResponse.getTrackAndTraceInfoResult)).toEqual({
      status: 'generated',
      carrier: 'dhl',
    });
  });

  it.each(Object.entries(DHL_TRACKING_STATUS_MAP))('should map code %s to %s', (code, status) => {
    const snapshot = toTrackingSnapshot(result([{ status: code, timestamp: '2026-12-08 10:00:00' }]));
    expect(snapshot.status).toBe(status);
    expect(snapshot.providerStatus).toBe(code);
    expect(snapshot.carrier).toBe('dhl');
  });

  it('should map an unknown code to in-transit without throwing', () => {
    expect(toTrackingSnapshot(result([{ status: 'XYZ', timestamp: '2026-12-08 10:00:00' }])).status).toBe('in-transit');
  });

  it('should let the latest terminal event win over a later non-terminal one', () => {
    const snapshot = toTrackingSnapshot(
      result([
        { status: 'DWP', timestamp: '2026-12-08 09:00:00' },
        { status: 'DOR', timestamp: '2026-12-09 14:30:00' },
        { status: 'SORT', timestamp: '2026-12-09 20:00:00' },
      ]),
    );
    expect(snapshot.status).toBe('delivered');
  });

  it('should convert Warsaw-local timestamps to real instants', () => {
    const snapshot = toTrackingSnapshot(
      result([
        // Winter time: UTC+1.
        { status: 'DWP', timestamp: '2026-12-08 09:00:00' },
        { status: 'DOR', timestamp: '2026-12-09 14:30:00' },
      ]),
    );
    expect(snapshot.dispatchedAt?.toISOString()).toBe('2026-12-08T08:00:00.000Z');
    expect(snapshot.deliveredAt?.toISOString()).toBe('2026-12-09T13:30:00.000Z');
  });

  it('should order events by time, not by position', () => {
    const snapshot = toTrackingSnapshot(
      result([
        { status: 'KGN', timestamp: '2026-12-09 08:00:00' },
        { status: 'DWP', timestamp: '2026-12-08 09:00:00' },
      ]),
    );
    expect(snapshot.status).toBe('in-transit');
    expect(snapshot.providerStatus).toBe('KGN');
  });
});
