/**
 * Furgonetka Credentials Writer Port
 *
 * Replaces the stored credential blob after a token refresh. Furgonetka's
 * refresh token is single-use and rotates, and the refresh kills the old
 * access token at once, so a refresh that is not stored strands the
 * connection. Implemented in the plugin's NestJS module over the host's
 * credentials service, which the `HostServices` bag does not carry.
 *
 * @module libs/integrations/furgonetka/src/domain/ports
 */
import type { FurgonetkaCredentials } from '../types/furgonetka-credentials.types';

export interface FurgonetkaCredentialsWriterPort {
  /** Replace the whole stored blob behind `credentialsRef`. */
  replace(credentialsRef: string, credentials: FurgonetkaCredentials): Promise<void>;
}
