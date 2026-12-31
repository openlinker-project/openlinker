/**
 * InPost Von Halsky Command Types
 *
 * What a command read says about an offer write that InPost runs in the
 * background.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/types
 */

export interface VonHalskyCommandFailureReason {
  readonly field: string | null;
  readonly message: string;
}

/**
 * `finished` means that InPost stopped working on the command. It does NOT
 * prove the write: a batch item for an offer that does not exist also ends as
 * `SUCCESS`. Only a read of the offer proves it.
 *
 * `expired` means that InPost no longer knows the command. It keeps a command
 * for 24 hours, and an id that never existed answers the same way.
 */
export type VonHalskyCommandState =
  | { readonly state: 'finished' }
  | { readonly state: 'failed'; readonly reasons: readonly VonHalskyCommandFailureReason[] }
  | { readonly state: 'running' }
  | { readonly state: 'expired' };
