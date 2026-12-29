/**
 * Furgonetka tracking webhook - decoder `control` check, envelope, translator.
 */
import { createHash } from 'node:crypto';
import type { InboundWebhookEvent } from '@openlinker/core/events';

import {
  FurgonetkaInboundWebhookDecoderAdapter,
  toWarsawIso,
} from '../furgonetka-inbound-webhook-decoder.adapter';
import { FurgonetkaWebhookEventTranslatorAdapter } from '../furgonetka-webhook-event-translator.adapter';

const TOKEN = 'webhook-secret';

function delivery(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    package_id: 123456,
    package_no: '0000905642858Q',
    partner_order_id: '',
    tracking: { state: 'collected', description: 'Nadanie paczki.', datetime: '2026-12-03 12:38:42', branch: 'Warszawa' },
    ...overrides,
  };
  const t = body.tracking as Record<string, string>;
  const head = [body.package_id, body.package_no, body.partner_order_id].map(String).join('');
  const control = createHash('md5')
    .update(`${head}${t.state}${t.description}${t.datetime}${t.branch}${TOKEN}`)
    .digest('hex');
  return { ...body, control };
}

const raw = (body: unknown): Buffer => Buffer.from(JSON.stringify(body));

describe('FurgonetkaInboundWebhookDecoderAdapter', () => {
  const decoder = new FurgonetkaInboundWebhookDecoderAdapter();

  it('should acknowledge with exactly the body Furgonetka verifies against', () => {
    expect(decoder.acknowledgement()).toEqual({ status: 'ok' });
  });

  it('should accept a delivery whose control matches the token', () => {
    expect(decoder.verify({ rawBody: raw(delivery()), headers: {}, secret: TOKEN })).toEqual({ ok: true });
  });

  it('should accept the control in upper case', () => {
    const body = delivery();
    body.control = String(body.control).toUpperCase();
    expect(decoder.verify({ rawBody: raw(body), headers: {}, secret: TOKEN }).ok).toBe(true);
  });

  it('should reject a wrong token, a tampered body or a missing control', () => {
    expect(decoder.verify({ rawBody: raw(delivery()), headers: {}, secret: 'other' }).ok).toBe(false);
    const tampered = { ...delivery(), tracking: { state: 'delivered', description: 'x', datetime: 'y', branch: '' } };
    expect(decoder.verify({ rawBody: raw(tampered), headers: {}, secret: TOKEN }).ok).toBe(false);
    const unsigned = delivery();
    delete unsigned.control;
    expect(decoder.verify({ rawBody: raw(unsigned), headers: {}, secret: TOKEN }).ok).toBe(false);
    expect(decoder.verify({ rawBody: Buffer.from('nope'), headers: {}, secret: TOKEN }).ok).toBe(false);
  });

  it('should treat a null field as empty, as Furgonetka does', () => {
    const body = delivery({ package_no: null });
    expect(decoder.verify({ rawBody: raw(body), headers: {}, secret: TOKEN }).ok).toBe(false);
    const t = body.tracking as Record<string, string>;
    body.control = createHash('md5')
      // package_no null and partner_order_id '' both contribute nothing.
      .update(`123456${t.state}${t.description}${t.datetime}${t.branch}${TOKEN}`)
      .digest('hex');
    expect(decoder.verify({ rawBody: raw(body), headers: {}, secret: TOKEN }).ok).toBe(true);
  });

  it('should route the package id with a deterministic event id', () => {
    const result = decoder.extractEnvelope(raw(delivery()));
    expect(result).toEqual({
      action: 'route',
      envelope: {
        eventId: '123456:collected:2026-12-03 12:38:42',
        eventType: 'tracking',
        occurredAt: '2026-12-03T12:38:42+01:00',
        objectType: 'shipment',
        externalId: '123456',
      },
    });
    expect(decoder.extractEnvelope(raw(delivery()))).toEqual(result);
  });

  it('should reject a body without a package id or a datetime', () => {
    expect(decoder.extractEnvelope(raw(delivery({ package_id: undefined }))).action).toBe('reject');
    expect(decoder.extractEnvelope(raw({ package_id: 1, tracking: { state: 'x' } })).action).toBe('reject');
    expect(decoder.extractEnvelope(Buffer.from('[]')).action).toBe('reject');
  });
});

describe('toWarsawIso', () => {
  it('should attach the Warsaw offset in winter and summer', () => {
    expect(toWarsawIso('2026-12-03 12:38:42')).toBe('2026-12-03T12:38:42+01:00');
    expect(toWarsawIso('2026-07-03 12:38:42')).toBe('2026-07-03T12:38:42+02:00');
    expect(toWarsawIso('2026-12-03T12:38:42+01:00')).toBe('2026-12-03T12:38:42+01:00');
  });
});

describe('FurgonetkaWebhookEventTranslatorAdapter', () => {
  const event: InboundWebhookEvent = {
    eventId: '123456:collected:x',
    provider: 'furgonetka',
    connectionId: 'c1',
    eventType: 'tracking',
    occurredAt: '2026-12-03T12:38:42+01:00',
    receivedAt: '2026-12-03T12:40:00Z',
    objectType: 'shipment',
    externalId: '123456',
  };

  it('should route a shipment event to the shipment domain by package id', () => {
    expect(new FurgonetkaWebhookEventTranslatorAdapter().translate(event)).toEqual({
      domain: 'shipment',
      externalId: '123456',
      eventType: 'tracking',
      occurredAt: '2026-12-03T12:38:42+01:00',
      payload: undefined,
    });
  });

  it('should drop anything that is not a shipment', () => {
    expect(new FurgonetkaWebhookEventTranslatorAdapter().translate({ ...event, objectType: 'order' })).toBeNull();
  });
});
