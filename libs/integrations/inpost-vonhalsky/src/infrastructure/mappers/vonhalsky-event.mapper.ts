/**
 * InPost Von Halsky Event Mapper
 *
 * Reads one row of an event stream. A row without an id or without the id of
 * its offer is refused, because the feed can do nothing with it.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers
 */
import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  readJsonInstant,
  readJsonObject,
  readJsonText,
} from '../../domain/policies/vonhalsky-json.policy';
import type { VonHalskyEvent } from '../../domain/types/vonhalsky-event.types';

export function readVonHalskyOfferEvent(row: unknown): VonHalskyEvent {
  const event = readJsonObject(row);
  const offer = readJsonObject(event?.offer);
  const id = readJsonText(event?.id);
  const subjectId = readJsonText(offer?.id);
  if (id === null || subjectId === null) {
    throw new VonHalskyUnreadableAnswerException('an offer event has no id');
  }
  return {
    id,
    subjectId,
    subjectExternalId: readJsonText(offer?.externalId),
    type: readJsonText(event?.offerEventType) ?? '',
    occurredAt: readJsonInstant(event?.occurredAt),
  };
}
