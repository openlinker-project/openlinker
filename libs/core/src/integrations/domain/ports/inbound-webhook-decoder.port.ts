/**
 * Inbound Webhook Decoder Port
 *
 * Per-provider capability that authenticates a third-party-native inbound
 * webhook and decodes its raw body into the host's neutral inbound envelope
 * (ADR-021). It is the upstream complement to `WebhookEventTranslatorPort`
 * (ADR-015): the decoder runs **at the controller, before dedup/publish** (it
 * needs the raw bytes, the per-connection secret, and must derive the dedup
 * `eventId` pre-publish); the translator runs after publish on the neutral
 * event.
 *
 * Registered per `provider` (the `/webhooks/:provider/:connectionId` path
 * segment) in `InboundWebhookDecoderRegistryService`. OpenLinker's own HMAC +
 * `WebhookRequestDto` envelope is the registered host default decoder — third
 * parties (InPost, DPD) register their own scheme. Only signature-verified
 * payloads reach `extractEnvelope`.
 *
 * @module libs/core/src/integrations/domain/ports
 * @see {@link DecodeResult} for the three-state extract outcome
 */
import type {
  DecodeResult,
  WebhookVerifyResult,
} from '../types/inbound-webhook-decoder.types';

export interface InboundWebhookDecoderPort {
  /**
   * Verify the request's signature over the raw body, using the per-connection
   * shared secret. Returns `ok` plus the normalized (epoch-ms) timestamp the
   * host feeds to the shared replay-window check. A scheme without a shared
   * secret (e.g. cert-based) resolves its own material and may ignore `secret`.
   *
   * `query` carries the delivery URL's query parameters (first value of each
   * key). It exists for a provider that also authenticates by a token in the
   * delivery URL (Shoper, alongside its body signature). It is OPTIONAL
   * and ignored by every signature-based decoder, so adding it did not touch an
   * existing implementer. Never log it: it may hold the credential.
   */
  verify(input: {
    rawBody: Buffer;
    headers: Record<string, string>;
    secret: string;
    query?: Readonly<Record<string, string>>;
  }): WebhookVerifyResult;

  /**
   * Decode the (already signature-verified) raw body into the neutral
   * envelope, or signal `ignore` (well-formed, not ours) / `reject`
   * (malformed). Must be total — never throw unbounded.
   */
  extractEnvelope(rawBody: Buffer, headers: Record<string, string>): DecodeResult;

  /**
   * Detect a provider-native subscription-verification handshake (e.g.
   * Infakt's `{"verification_code": "..."}` ping the endpoint must echo back
   * to activate the webhook) and return the exact JSON body to echo, or
   * `null` if this isn't a handshake request. Runs BEFORE `verify` — a
   * handshake ping precedes any signed traffic and predates a rotated
   * secret being meaningful. Optional: providers without a handshake step
   * omit it, and the host skips straight to `verify`.
   */
  detectHandshake?(rawBody: Buffer, headers: Record<string, string>): Record<string, unknown> | null;

  /**
   * The JSON body a provider requires in answer to every delivery the host
   * accepted, sent with 200 instead of the default bodiless 202. Furgonetka
   * verifies a webhook only when it answers exactly 200 `{"status":"ok"}`
   * (measured on its sandbox, 2026-12-07). Optional: providers that accept a
   * 202 omit it. Refusals (400/401/404) keep their own status either way.
   */
  acknowledgement?(): Record<string, unknown>;
}
