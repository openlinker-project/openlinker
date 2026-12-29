/**
 * Mapping pairing types (#1784)
 *
 * The resolved source -> destination pairing for the order Mapping
 * Configuration page. Mirrors the backend partner resolution
 * (`MappingOptionsController.resolvePartnerConnectionId`): a marketplace
 * connection carries `config.masterCatalogConnectionId` pointing at exactly
 * one master shop, so the pair is determined, not freely chosen.
 *
 * @module apps/web/src/features/mappings/hooks
 */

import type { Connection } from '../../connections';

/** Why the pairing rule refused a source connection (#4575). */
export type MappingPairingRefusalReason = 'not-linked' | 'catalog-missing';

export type MappingPairing =
  | { status: 'loading' }
  /** A connection read failed. `error` is the API error. */
  | { status: 'error'; reason: 'read-failed'; error: Error }
  /**
   * The pairing rule refused the source (#4575). The page has its own copy for
   * each reason, because there is no API error to describe.
   */
  | { status: 'error'; reason: MappingPairingRefusalReason }
  /** Source platform is not in the FE supported-pairs allowlist. */
  | { status: 'unsupported'; source: Connection; destination: Connection | null }
  /** Opened from a master shop that has no paired source connection. */
  | { status: 'no-source'; master: Connection }
  /** Opened from a master shop with several paired sources - operator must pick. */
  | { status: 'pick-source'; master: Connection; candidates: Connection[] }
  /**
   * A supported source the operator set to "No catalog" (`config.catalogueMode:
   * 'none'`, #4280) and that has no catalogue linked. Not an error (#4575): the
   * source-keyed settings (fulfillment, documents) still apply; only the tabs
   * that map onto a catalogue do not.
   */
  | { status: 'no-catalogue'; source: Connection }
  /** Resolved, unambiguous, supported pair. `source` owns the mapping data. */
  | { status: 'ready'; source: Connection; destination: Connection };
