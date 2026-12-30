/**
 * Shop Product Link Exceptions (#4729)
 *
 * @module libs/core/src/listings/domain/exceptions
 */
import type { ShopProductLinkBlocker } from '../types/shop-product-link.types';

/** Products of this shop cannot be linked, whatever the operator does on the page. */
export class ShopProductLinkBlockedException extends Error {
  constructor(
    public readonly connectionId: string,
    public readonly blocker: ShopProductLinkBlocker
  ) {
    super(`Products of connection ${connectionId} cannot be linked: ${blocker}`);
    this.name = 'ShopProductLinkBlockedException';
    Error.captureStackTrace(this, this.constructor);
  }
}

/** The check of this shop is not in the state the action needs. */
export class ShopProductLinkBusyException extends Error {
  constructor(public readonly connectionId: string) {
    super(`The products of connection ${connectionId} are being checked or linked right now`);
    this.name = 'ShopProductLinkBusyException';
    Error.captureStackTrace(this, this.constructor);
  }
}

export class ShopProductLinkNotFoundException extends Error {
  constructor(
    public readonly connectionId: string,
    public readonly linkId: string
  ) {
    super(`Connection ${connectionId} has no linked shop product ${linkId}`);
    this.name = 'ShopProductLinkNotFoundException';
    Error.captureStackTrace(this, this.constructor);
  }
}
