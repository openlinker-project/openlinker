/**
 * WooCommerce Missing Permission Exception
 *
 * Thrown by WooCommerceHttpClient when WooCommerce accepted the consumer key
 * but refused the request: the key's own permission level (Read / Write /
 * Read/Write) does not allow the method, or the WordPress user the key belongs
 * to lacks the capability for that endpoint (#4459).
 *
 * Deliberately NOT a WooCommerceUnauthorizedException: the key is valid, so the
 * connection must not be flagged needs_reauth. The message leads with core's
 * `missingPermissionErrorText` so the Health tab names the endpoint group.
 *
 * @module libs/integrations/woocommerce/src/domain/exceptions
 */
export class WooCommerceMissingPermissionException extends Error {
  constructor(
    message: string,
    /** Endpoint group under `/wp-json/wc/v3/` (e.g. `orders`). */
    readonly permissionCode: string,
    readonly access: 'read' | 'write',
    readonly statusCode: number,
    /** WooCommerce's body code (e.g. `woocommerce_rest_cannot_view`). */
    readonly errorCode?: string,
  ) {
    super(message);
    this.name = 'WooCommerceMissingPermissionException';
    Error.captureStackTrace(this, this.constructor);
  }
}
