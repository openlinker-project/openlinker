/**
 * InPost Von Halsky Organization Access Exception
 *
 * InPost answers 403 with an empty body when the application may not use the
 * organization in the path. The keys are fine, so this is a wrong setting and
 * must not move the connection to `needs_reauth`.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/exceptions
 */
export class VonHalskyOrganizationAccessException extends Error {
  constructor(public readonly organizationId: string) {
    super(
      `InPost Von Halsky refused organization ${organizationId}: this application cannot use it. ` +
        'Copy the Organization ID from Integrations -> API in the Merchant Portal. ' +
        'It is the id of the brand, not the first id in the portal address',
    );
    this.name = 'VonHalskyOrganizationAccessException';
    Error.captureStackTrace(this, VonHalskyOrganizationAccessException);
  }
}
