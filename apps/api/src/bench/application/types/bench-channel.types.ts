/**
 * The sales channel a bench row came from (#4367)
 *
 * The order's source connection, projected to the three facts a chip needs.
 * `null` on a view means the source connection is gone or could not be read.
 *
 * @module apps/api/src/bench/application/types
 */
export interface BenchChannelView {
  readonly connectionId: string;
  readonly name: string;
  readonly platformType: string;
}
