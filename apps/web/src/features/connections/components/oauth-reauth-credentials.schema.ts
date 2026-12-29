/**
 * OAuth re-auth app-credentials schema (#4569)
 *
 * The two fields the operator types only when the server has no stored app
 * credentials for the connection, or when they changed them at the provider.
 *
 * @module features/connections/components
 */
import { z } from 'zod';
import { schemaMessage } from '../lib/schema-message';

const msg = schemaMessage('oauthReauthSchema');

export const oauthReauthCredentialsSchema = z.object({
  clientId: z.string().trim().min(1, msg('clientIdRequired')),
  clientSecret: z.string().trim().min(1, msg('clientSecretRequired')),
});

export type OAuthReauthCredentialsFormValues = z.input<typeof oauthReauthCredentialsSchema>;
export type OAuthReauthCredentialsFormSubmission = z.output<typeof oauthReauthCredentialsSchema>;
