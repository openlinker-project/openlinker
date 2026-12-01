/** /v1/bench/* responses for a bench catalog entry. `kind` picks the parcel (open | closed); `idle` serves an empty open slot. */
import { works, parcel, closedParcel, docs, hr } from './mock-data.mjs';

export function benchFixtures({ role, kind = 'open' }) {
  const staff = role === 'operator' || role === 'admin';
  const closed = kind === 'closed';
  return {
    '/bench/work/1/parcel': closed ? closedParcel : parcel,
    '/bench/work/1/documents': docs(closed),
    '/bench/work/1/presence': { others: [] },
    '/bench/work/1/activity': { entries: [] },
    '/bench/work': { works: role === 'packer' ? works.filter((x) => x.assignmentState !== 'assigned-other') : works, executorName: 'Warehouse packing', routing: { ready: true, reason: null }, total: works.length },
    '/bench/metrics': { packedToday: 23, packedYesterday: 20, toPackAllBenches: 37 },
    '/bench/work/packed-today': { works: [{ workId: 'p1', orderReference: '123456770', buyerName: 'Ola Kruk', parcelIndex: 1, parcelTotal: 1, closedAt: hr(14, 21), packedByUserId: null }], total: role === 'packer' ? 9 : 23 },
    '/bench/unlabelled-parcels': { parcels: staff ? [{ workId: 'u1', orderReference: '123456760', parcelIndex: 1, parcelTotal: 1, closedAt: hr(13, 0), carrier: 'InPost', providerCode: null }] : [], total: staff ? 1 : 0, truncated: false },
  };
}
