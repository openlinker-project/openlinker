/**
 * Base Bundle Types
 *
 * The answer of the bundle mapper. A bundle OpenLinker cannot use as Base states it
 * is reported with the components at fault, never as a shorter composition.
 *
 * @module libs/integrations/baselinker/src/domain/types
 */
import type { ExternalBundleComposition } from '@openlinker/core/products';

export type BaselinkerBundleRead =
  | { readonly kind: 'not-a-bundle' }
  | { readonly kind: 'bundle'; readonly composition: ExternalBundleComposition }
  | {
      readonly kind: 'unreadable';
      /** Base ids of the components at fault. */
      readonly componentIds: readonly string[];
      /** One English sentence per component, for logs and the operator's error detail. */
      readonly detail: string;
    };
