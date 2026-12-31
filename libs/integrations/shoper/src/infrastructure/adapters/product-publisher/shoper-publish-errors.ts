/**
 * Shoper Publish Errors
 *
 * How the product publisher turns a refusal or a Shoper answer into the
 * neutral publish exceptions, shared by the single-product path and the
 * variant-group writer so both classify a failure the same way.
 *
 * @module libs/integrations/shoper/src/infrastructure/adapters/product-publisher
 */
import {
  ProductPublishRejectedException,
  ProductPublishTargetNotFoundException,
} from '@openlinker/core/listings';

import { ShoperApiError } from '../../../domain/exceptions/shoper-api.error';

/** A terminal refusal with a stable code and an operator-facing message. */
export function shoperPublishRefusal(
  adapterKey: string,
  code: string,
  message: string,
): ProductPublishRejectedException {
  return new ProductPublishRejectedException(adapterKey, 0, [{ code, message }]);
}

/**
 * An upsert onto a record Shoper says is gone is a stale mapping, which core
 * repairs by recreating; any other 4xx is the shop refusing the payload. The
 * transient ones (408, 429), an auth rejection and everything that is not a
 * Shoper answer propagate so the job retries (or the connection is flagged).
 */
export function toShoperPublishError(
  error: unknown,
  externalProductId: string | null,
  adapterKey: string,
): unknown {
  if (!(error instanceof ShoperApiError)) {
    return error;
  }
  if (externalProductId !== null && error.isResourceNotFound()) {
    return new ProductPublishTargetNotFoundException(adapterKey, externalProductId);
  }
  if (error.isAuthRejection() || error.statusCode === 408 || error.statusCode === 429) {
    return error;
  }
  if (error.statusCode >= 400 && error.statusCode < 500) {
    return new ProductPublishRejectedException(adapterKey, error.statusCode, [
      { code: error.errorCode ?? 'shoper_rejected', message: error.message },
    ]);
  }
  return error;
}

/** Whether a failure is the shop refusing the request (a 4xx that is not transient or auth). */
export function isShoperRefusal(error: unknown): error is ShoperApiError {
  return (
    error instanceof ShoperApiError &&
    error.statusCode >= 400 &&
    error.statusCode < 500 &&
    error.statusCode !== 408 &&
    error.statusCode !== 429 &&
    !error.isAuthRejection()
  );
}

/** A short, token-free reason for a warning. */
export function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
