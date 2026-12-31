/**
 * Pack-bench query keys (#2416, `W3b-3`)
 *
 * `all` is a valid invalidation ancestor of every key below, which is what the
 * expedite mutation invalidates so the list re-sorts immediately rather than at
 * the next poll.
 *
 * `work()` is the whole bench and `work(id)` one sales space of it (#4667). The
 * first is a prefix of the second, so invalidating `work()` refreshes both.
 *
 * @module apps/web/src/features/bench/api
 */
export const benchQueryKeys = {
  all: ['bench'] as const,
  work: (salesSpaceId: string | null = null) =>
    salesSpaceId === null ? (['bench', 'work'] as const) : (['bench', 'work', salesSpaceId] as const),
  // #2418. Keyed by work id, unlike `work()`: a bench holds one open box at a
  // time but a packer switching between two must not read the first one's lines
  // under the second one's key — that is a verified count shown against the
  // wrong box, which is the one thing this surface may never do.
  parcel: (workId: string) => ['bench', 'parcel', workId] as const,
  documents: (workId: string) => ['bench', 'documents', workId] as const,
  // Keyed by the shipment too: a replaced label ("Change size") keeps the work but is a
  // new shipment, so the voided label's bytes can never be served from this key.
  labelPreview: (workId: string, shipmentId: string) =>
    ['bench', 'label-preview', workId, shipmentId] as const,
  // #3647. Its own key: the link is fetched only while the card offers it.
  receiptLink: (workId: string) => ['bench', 'receipt-link', workId] as const,
  unlabelled: (salesSpaceId: string | null = null) => ['bench', 'unlabelled', salesSpaceId] as const,
  // #3401 mockup-parity epic.
  activity: (workId: string) => ['bench', 'activity', workId] as const,
  packedToday: (salesSpaceId: string | null = null) => ['bench', 'packed-today', salesSpaceId] as const,
  metrics: (salesSpaceId: string | null = null) => ['bench', 'metrics', salesSpaceId] as const,
  /** #3406 — who else has this box open. Polled, never invalidated by hand. */
  presence: (workId: string) => ['bench', 'presence', workId] as const,
};
