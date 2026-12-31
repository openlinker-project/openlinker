/**
 * InPost Von Halsky Order Event Mapper
 *
 * Reads one row of the order event stream. An order event carries only the id
 * of its order (spike E50). A row without an id or without the id of its order
 * is refused, because the feed can do nothing with it.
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

export function readVonHalskyOrderEvent(row: unknown): VonHalskyEvent {
  const event = readJsonObject(row);
  const id = readJsonText(event?.id);
  const subjectId = readJsonText(readJsonObject(event?.order)?.id);
  if (id === null || subjectId === null) {
    throw new VonHalskyUnreadableAnswerException('an order event has no id');
  }
  return {
    id,
    subjectId,
    subjectExternalId: null,
    type: readJsonText(event?.orderEventType) ?? '',
    occurredAt: readJsonInstant(event?.occurredAt),
  };
}
