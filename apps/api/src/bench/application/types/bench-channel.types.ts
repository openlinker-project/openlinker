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
  /**
   * The sales space the connection belongs to (#4667), `null` when there is only
   * one or none. Its `name` is `null` for the default one nobody has named. It
   * travels with the parcel because a packer may not read sales spaces.
   */
  readonly salesSpace: BenchSalesSpaceView | null;
}

export interface BenchSalesSpaceView {
  readonly id: string;
  readonly name: string | null;
  readonly color: string;
}
