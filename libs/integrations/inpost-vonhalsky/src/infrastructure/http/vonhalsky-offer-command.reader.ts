/**
 * InPost Von Halsky Offer Command Reader
 *
 * Reads how a background offer write is going. The caller holds a command id
 * from a create, a batch stock or price write, a close, a reopen or an
 * attachment. `PATCH /offers/{offerId}` answers at once and has no command.
 *
 * `finished` is not a confirmation: see `VonHalskyCommandState`.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/http
 */
import { Logger } from '@openlinker/shared/logging';

import { VonHalskyApiException } from '../../domain/exceptions/vonhalsky-api.exception';
import { maskVonHalskyText } from '../../domain/policies/vonhalsky-error-body.policy';
import type { VonHalskyCommandResponse } from '../../domain/types/vonhalsky-api.types';
import type {
  VonHalskyCommandFailureReason,
  VonHalskyCommandState,
} from '../../domain/types/vonhalsky-command.types';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
} from './vonhalsky-http-client.interface';

export class VonHalskyOfferCommandReader {
  private readonly logger = new Logger(VonHalskyOfferCommandReader.name);

  constructor(
    private readonly client: IVonHalskyHttpClient,
    private readonly organizationId: string,
  ) {}

  async read(commandId: string): Promise<VonHalskyCommandState> {
    let answer: VonHalskyCommandResponse | null | undefined;
    try {
      answer = (await this.client.get(
        vonHalskyOrganizationPath(
          this.organizationId,
          `/offers/commands/${encodeURIComponent(commandId)}`,
        ),
      )) as VonHalskyCommandResponse | null | undefined;
    } catch (error) {
      if (error instanceof VonHalskyApiException && error.statusCode === 404) {
        return { state: 'expired' };
      }
      throw error;
    }

    switch (answer?.status) {
      case 'SUCCESS':
        return { state: 'finished' };
      case 'FAILURE':
        return { state: 'failed', reasons: readReasons(answer.errors) };
      case 'PENDING':
        return { state: 'running' };
      default:
        // InPost forgets a command after 24 hours, so this cannot last for ever.
        this.logger.warn(
          `InPost Von Halsky command ${commandId} has an unknown status: ${String(answer?.status)}`,
        );
        return { state: 'running' };
    }
  }
}

function readReasons(errors: unknown): VonHalskyCommandFailureReason[] {
  if (!Array.isArray(errors)) {
    return [];
  }
  return errors.flatMap((entry: unknown) => {
    const row = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    return typeof row.message === 'string' && row.message.length > 0
      ? [
          {
            field: typeof row.fieldName === 'string' ? row.fieldName : null,
            message: maskVonHalskyText(row.message),
          },
        ]
      : [];
  });
}
