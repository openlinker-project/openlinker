/**
 * Furgonetka Inbound Webhook Decoder (ADR-021)
 *
 * Authenticates and decodes Furgonetka tracking webhooks at the host ingress
 * (`/webhooks/furgonetka/:connectionId`). Measured on the sandbox:
 *
 *   POST application/json
 *   {"package_id":123456,"package_no":"...","partner_order_id":"",
 *    "tracking":{"state":"collected","description":"...",
 *                "datetime":"2026-12-03 12:38:42","branch":"..."},
 *    "control":"<md5>"}
 *   control = md5(package_id . package_no . partner_order_id . state .
 *                 description . datetime . branch . token)
 *
 * `token` is the secret OpenLinker handed Furgonetka at provisioning. A null
 * field contributes nothing to the concatenation (PHP semantics on their side).
 * There is no timestamp header, so the host's replay window is skipped and the
 * durable `eventId` dedup gate (`package_id:state:datetime`) collapses replays.
 *
 * The body is a trigger only: the routed refresh re-reads the package through
 * `getTracking`, so the state carried here is never trusted as the status.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { DecodeResult, InboundWebhookDecoderPort, WebhookVerifyResult } from '@openlinker/core/integrations';

interface FurgonetkaWebhookBody {
  readonly package_id?: unknown;
  readonly package_no?: unknown;
  readonly partner_order_id?: unknown;
  readonly tracking?: {
    readonly state?: unknown;
    readonly description?: unknown;
    readonly datetime?: unknown;
    readonly branch?: unknown;
  } | null;
  readonly control?: unknown;
}

const LOCAL_DATETIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/;

function parse(rawBody: Buffer): FurgonetkaWebhookBody | null {
  try {
    const body: unknown = JSON.parse(rawBody.toString('utf8'));
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as FurgonetkaWebhookBody) : null;
  } catch {
    return null;
  }
}

function part(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/** The `control` Furgonetka computes for this body and token. */
export function computeFurgonetkaControl(body: FurgonetkaWebhookBody, token: string): string {
  const tracking = body.tracking ?? {};
  const joined = [
    body.package_id,
    body.package_no,
    body.partner_order_id,
    tracking.state,
    tracking.description,
    tracking.datetime,
    tracking.branch,
  ]
    .map(part)
    .join('');
  return createHash('md5').update(`${joined}${token}`, 'utf8').digest('hex');
}

/**
 * Furgonetka stamps Warsaw local time without an offset; the envelope wants
 * ISO 8601, so the Warsaw offset for that instant is attached.
 */
export function toWarsawIso(local: string): string {
  const match = LOCAL_DATETIME.exec(local);
  if (!match) {
    return local;
  }
  const naive = `${match[1]}T${match[2]}`;
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Warsaw', timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${naive}Z`))
    .find((p) => p.type === 'timeZoneName')?.value;
  const offset = zone?.replace('GMT', '') || '+00:00';
  return `${naive}${offset}`;
}

export class FurgonetkaInboundWebhookDecoderAdapter implements InboundWebhookDecoderPort {
  verify(input: { rawBody: Buffer; headers: Record<string, string>; secret: string }): WebhookVerifyResult {
    const body = parse(input.rawBody);
    if (!body || typeof body.control !== 'string' || input.secret.length === 0) {
      return { ok: false };
    }
    const expected = Buffer.from(computeFurgonetkaControl(body, input.secret));
    const provided = Buffer.from(body.control.toLowerCase());
    // timingSafeEqual throws on unequal lengths.
    return { ok: provided.length === expected.length && timingSafeEqual(provided, expected) };
  }

  /**
   * Furgonetka verifies the webhook URL, and treats a delivery as received,
   * only on 200 with exactly this body: `{}`, `{"received":true}` and a 202
   * with this body all leave the check at `error` (sandbox, 2026-12-07).
   */
  acknowledgement(): Record<string, unknown> {
    return { status: 'ok' };
  }

  extractEnvelope(rawBody: Buffer): DecodeResult {
    const body = parse(rawBody);
    if (!body) {
      return { action: 'reject', reason: 'body is not a JSON object' };
    }
    const packageId = part(body.package_id);
    if (packageId.length === 0) {
      return { action: 'reject', reason: 'no package_id in payload' };
    }
    const state = part(body.tracking?.state);
    const datetime = part(body.tracking?.datetime);
    if (datetime.length === 0) {
      return { action: 'reject', reason: 'missing tracking.datetime' };
    }
    return {
      action: 'route',
      envelope: {
        eventId: `${packageId}:${state}:${datetime}`,
        eventType: 'tracking',
        occurredAt: toWarsawIso(datetime),
        objectType: 'shipment',
        externalId: packageId,
      },
    };
  }
}
