/**
 * Master Bundle Unreadable Error
 *
 * Neutral domain error a `BundleReader` adapter raises when the master states a
 * bundle whose composition OpenLinker cannot use as given: a component the master
 * no longer has, a component that names a product with variants but no variant,
 * a component that is itself a bundle, or a quantity that is not a positive whole
 * number. A shortened or guessed composition would hold and decrement the wrong
 * stock, so the read refuses instead.
 *
 * Core reports it to the operator as `BundleMasterSyncRefusedError` with the reason
 * `component-unreadable` and the component ids, in the master's own identifiers.
 *
 * @module libs/core/src/products/domain/exceptions
 */
export class MasterBundleUnreadableError extends Error {
  constructor(
    public readonly externalProductId: string,
    public readonly connectionId: string,
    /** The master's ids of the components that cannot be used. */
    public readonly componentIds: readonly string[],
    public readonly detail: string,
  ) {
    super(
      `Bundle ${externalProductId} cannot be read from the master (connectionId=${connectionId}): ${detail}`,
    );
    this.name = 'MasterBundleUnreadableError';

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, MasterBundleUnreadableError);
    }
  }
}
