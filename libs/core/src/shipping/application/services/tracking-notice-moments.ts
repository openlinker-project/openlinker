/**
 * Tracking-Notice Moment Resolution Helper
 *
 * Splits an order's participants by the moment each one wants to be told the
 * parcel shipped (#4465): `on-label` or `on-handover`. Shared by the two places
 * that act at label time - the label purchase deciding whether to enqueue the
 * notification at all, and the notification deciding whom to tell.
 *
 * Participants come from the order's identifier mappings, the same store the
 * lifecycle relay fans out over, minus the carrier connection the relay
 * excludes as origin. Each participant's config is read through the
 * metadata-only `getAdapter` lookup, so no adapter is constructed.
 *
 * Never throws. A participant whose config cannot be read counts as
 * `on-handover`, and an order whose participants cannot be listed yields no
 * `on-label` participant: a "shipped" notice sent on a guess cannot be
 * recalled, while one sent late only waits for the pickup or the operator.
 *
 * A bare colocated helper rather than a service, like `resolve-carrier-hint.ts`.
 *
 * @module libs/core/src/shipping/application/services
 */
import {
  CORE_ENTITY_TYPE,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { LoggerPort } from '@openlinker/shared/logging';

import { readTrackingNoticeMoment } from '../../domain/types/dispatch-notification.types';

export interface ParticipantNoticeMoments {
  onLabel: string[];
  onHandover: string[];
}

export async function resolveParticipantNoticeMoments(
  identifierMapping: IIdentifierMappingService,
  integrations: IIntegrationsService,
  orderId: string,
  carrierConnectionId: string,
  logger: LoggerPort
): Promise<ParticipantNoticeMoments> {
  let participants: string[];
  try {
    const mappings = await identifierMapping.getExternalIds(CORE_ENTITY_TYPE.Order, orderId);
    participants = [...new Set(mappings.map((m) => m.connectionId))].filter(
      (connectionId) => connectionId !== carrierConnectionId
    );
  } catch (error) {
    logger.warn(
      `tracking_notice_participants_unreadable orderId=${orderId}: ${message(error)}. ` +
        `Nobody is told at label time; the handover or the operator's action still tells them.`
    );
    return { onLabel: [], onHandover: [] };
  }

  const result: ParticipantNoticeMoments = { onLabel: [], onHandover: [] };
  for (const connectionId of participants) {
    let onLabel = false;
    try {
      const { connection } = await integrations.getAdapter(connectionId);
      onLabel = readTrackingNoticeMoment(connection.config) === 'on-label';
    } catch (error) {
      logger.warn(
        `tracking_notice_moment_unreadable connectionId=${connectionId} orderId=${orderId}: ` +
          `${message(error)}. Treating it as on-handover.`
      );
    }
    (onLabel ? result.onLabel : result.onHandover).push(connectionId);
  }
  return result;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
