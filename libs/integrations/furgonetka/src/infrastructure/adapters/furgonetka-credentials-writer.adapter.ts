/**
 * Furgonetka Credentials Writer
 *
 * `FurgonetkaCredentialsWriterPort` over the host's credentials service:
 * replaces the encrypted blob behind a `db:` credentials ref with a refreshed
 * token pair. A ref that is not database-backed cannot be rewritten, which
 * would lose the rotated refresh token, so it is refused loudly.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import type { ICredentialsService } from '@openlinker/core/integrations';

import { FurgonetkaConfigException } from '../../domain/exceptions/furgonetka-config.exception';
import type { FurgonetkaCredentialsWriterPort } from '../../domain/ports/furgonetka-credentials-writer.port';
import type { FurgonetkaCredentials } from '../../domain/types/furgonetka-credentials.types';

const DB_REF_PREFIX = 'db:';

export class FurgonetkaCredentialsWriterAdapter implements FurgonetkaCredentialsWriterPort {
  constructor(private readonly credentials: ICredentialsService) {}

  async replace(credentialsRef: string, next: FurgonetkaCredentials): Promise<void> {
    if (!credentialsRef.startsWith(DB_REF_PREFIX)) {
      throw new FurgonetkaConfigException(
        `refreshed Furgonetka tokens can only be stored for database-backed credentials (${credentialsRef})`,
      );
    }
    await this.credentials.update(credentialsRef.slice(DB_REF_PREFIX.length), {
      credentialsJson: { ...next },
    });
  }
}
