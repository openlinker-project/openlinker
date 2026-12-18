/**
 * Furgonetka Webhook Event Translator (ADR-015 / ADR-021)
 *
 * Maps the decoded Furgonetka tracking event onto the `shipment` inbound
 * domain; the routing policy turns that into a status re-read by
 * `providerShipmentId` (= the Furgonetka `package_id`). Total: returns null for
 * anything that is not a shipment, never throws.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import type { InboundWebhookEvent } from '@openlinker/core/events';
import type { CanonicalInboundEvent, WebhookEventTranslatorPort } from '@openlinker/core/integrations';

export class FurgonetkaWebhookEventTranslatorAdapter implements WebhookEventTranslatorPort {
  translate(event: InboundWebhookEvent): CanonicalInboundEvent | null {
    if (event.objectType !== 'shipment') {
      return null;
    }
    return {
      domain: 'shipment',
      externalId: event.externalId,
      eventType: event.eventType,
      occurredAt: event.occurredAt,
      payload: event.payload,
    };
  }
}
